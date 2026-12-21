const path = require("node:path");
const { afterEach, test } = require("node:test");
const assert = require("node:assert/strict");
const { loadModule: load } = require("./helpers/load-module.cjs");
const { setDmsAiPort } = require("../dist/dms-ai.js");
const { Hook } = require("@antelopejs/interface-dms/hooks");
const { eraseDeletedUser } = require("../dist/assistant/user-deleted.js");

const BACKEND_URL = "http://127.0.0.1:41234";

/** @type {(() => void)[]} */
const restores = [];

/**
 * @param {unknown[]} registrations - Receives each frontend module registered.
 * @param {unknown[]} sidecars - Receives the options of each sidecar spawned.
 * @param {{ builders?: unknown[], hooks?: { name: string, handler: unknown }[], savedPrompts?: string[] }} [runtime] - What receives the config each builder construct gets, what receives each DMS hook handler registered, and what records the saved prompts' starts and stops.
 */
function loadModule(
  registrations,
  sidecars,
  { builders = [], hooks = [], savedPrompts = [] } = {},
) {
  setDmsAiPort({
    getConfig: async () => ({
      analyst: "data",
      actions: false,
      subscription: "member",
    }),
    getMemberCredential: async () => undefined,
    getMemberState: async () => ({
      read: "data",
      act: false,
      subscription: "member",
    }),
    myAgentsPath: "/me/agents",
  });
  const { loaded, records, restore } = load();
  restores.push(restore);
  records.registrations = registrations;
  records.sidecars = sidecars;
  records.builders = builders;
  records.hooks = hooks;
  records.savedPrompts = savedPrompts;
  return loaded;
}

afterEach(() => {
  for (const restore of restores.splice(0)) restore();
  setDmsAiPort(undefined);
});

void test("registers one Vue frontend with its /ai backend prefix and preserves sidecar inputs without launching an agent", async () => {
  /** @type {unknown[]} */
  const registrations = [];
  /** @type {unknown[]} */
  const sidecars = [];
  const loaded = loadModule(registrations, sidecars);
  await loaded.construct({ backendUrl: BACKEND_URL });
  await loaded.start();
  assert.deepEqual(registrations, [
    {
      name: "@antelopejs/dms-assistant-frontend-vue",
      sourcePath: path.resolve(__dirname, "../frontend-vue"),
      renderer: { name: "vue", version: "3" },
      priority: 100,
      backendProxies: [{ path: "/ai/**", auth: "session" }],
    },
  ]);
  assert.deepEqual(sidecars, [
    {
      hostProjectRoot: process.cwd(),
      backendUrl: BACKEND_URL,
      moduleRoots: ["fixture-module"],
      skillDirs: ["fixture-skills"],
      builderEnabled: true,
    },
  ]);
});

void test("erases a deleted user's data: registers the handler for Hook.USER_DELETED on start (fails a module that registers none, keeping the conversations)", async () => {
  /** @type {{ name: string, handler: unknown }[]} */
  const hooks = [];
  const loaded = loadModule([], [], { hooks });
  await loaded.construct(undefined);
  await loaded.start();
  assert.deepEqual(hooks, [
    { name: Hook.USER_DELETED, handler: eraseDeletedUser },
  ]);
});

void test("omits the origins the project did not configure", async () => {
  /** @type {unknown[]} */
  const sidecars = [];
  const loaded = loadModule([], sidecars);
  await loaded.construct(undefined);
  await loaded.start();
  assert.deepEqual(sidecars, [
    {
      hostProjectRoot: process.cwd(),
      moduleRoots: ["fixture-module"],
      skillDirs: ["fixture-skills"],
      builderEnabled: true,
    },
  ]);
});

void test("ignores config entries that are not usable origins", async () => {
  /** @type {unknown[]} */
  const sidecars = [];
  const loaded = loadModule([], sidecars);
  await loaded.construct({ backendUrl: "   ", unknown: 5010 });
  await loaded.start();
  assert.deepEqual(sidecars, [
    {
      hostProjectRoot: process.cwd(),
      moduleRoots: ["fixture-module"],
      skillDirs: ["fixture-skills"],
      builderEnabled: true,
    },
  ]);
});

void test("constructs the builder with its own config, never the assistant keys or projectRoot", async () => {
  /** @type {unknown[]} */
  const builders = [];
  /** @type {unknown[]} */
  const sidecars = [];
  const loaded = loadModule([], sidecars, { builders });
  await loaded.construct({
    backendUrl: BACKEND_URL,
    builder: { projectRoot: "/app/src", api: { enabled: "yes" } },
  });
  await loaded.start();
  assert.deepEqual(builders, [{ api: { enabled: undefined } }]);
  assert.deepEqual(sidecars, [
    {
      hostProjectRoot: process.cwd(),
      backendUrl: BACKEND_URL,
      moduleRoots: ["fixture-module"],
      skillDirs: ["fixture-skills"],
      builderEnabled: true,
    },
  ]);
});

void test("constructs the builder on its defaults when the project sets no builder config", async () => {
  /** @type {unknown[]} */
  const builders = [];
  const loaded = loadModule([], [], { builders });
  await loaded.construct({ builder: "on" });
  assert.deepEqual(builders, [undefined]);
});

void test("starts the saved prompts' scheduler and hooks in start, and stops them in destroy (fails a module that leaves the scheduler's timer running across a hot reload)", async () => {
  /** @type {string[]} */
  const savedPrompts = [];
  const loaded = loadModule([], [], { savedPrompts });
  await loaded.construct(undefined);
  assert.deepEqual(savedPrompts, []);
  await loaded.start();
  assert.deepEqual(savedPrompts, ["start"]);
  await loaded.destroy();
  assert.deepEqual(savedPrompts, ["start", "stop"]);
});
