const path = require("node:path");
const { afterEach, test } = require("node:test");
const assert = require("node:assert/strict");
const { loadModule: load } = require("./helpers/load-module.cjs");
const { setDmsAiPort } = require("../dist/dms-ai.js");
const { Hook } = require("@antelopejs/interface-dms/hooks");
const { eraseUserConversations } = require("../dist/assistant/user-deleted.js");

const BACKEND_URL = "http://127.0.0.1:41234";

/** @type {(() => void)[]} */
const restores = [];

/**
 * @param {unknown[]} registrations - Receives each frontend module registered.
 * @param {unknown[]} sidecars - Receives the options of each sidecar spawned.
 * @param {{ dev?: boolean, builders?: unknown[], hooks?: { name: string, handler: unknown }[] }} [runtime] - Whether the project runs in development, what receives the config each builder construct gets, and what receives each DMS hook handler registered.
 */
function loadModule(
  registrations,
  sidecars,
  { dev = true, builders = [], hooks = [] } = {},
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
  const { loaded, records, restore } = load({ dev });
  restores.push(restore);
  records.registrations = registrations;
  records.sidecars = sidecars;
  records.builders = builders;
  records.hooks = hooks;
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
      configKey: "dmsBuilder",
      options: { enabled: true },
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

void test("erases a deleted user's conversations: registers the handler for Hook.USER_DELETED on start (fails a module that registers none, keeping the conversations)", async () => {
  /** @type {{ name: string, handler: unknown }[]} */
  const hooks = [];
  const loaded = loadModule([], [], { hooks });
  await loaded.construct(undefined);
  await loaded.start();
  assert.deepEqual(hooks, [
    { name: Hook.USER_DELETED, handler: eraseUserConversations },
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

void test("turns the builder off in the frontend registration outside development", async () => {
  /** @type {{ options?: unknown }[]} */
  const registrations = [];
  const loaded = loadModule(registrations, [], { dev: false });
  await loaded.construct(undefined);
  await loaded.start();
  assert.deepEqual(
    registrations.map((registration) => registration.options),
    [{ enabled: false }],
  );
});

void test("an explicit builder.api.enabled overrides the development default", async () => {
  /** @type {{ options?: unknown }[]} */
  const registrations = [];
  const loaded = loadModule(registrations, [], { dev: false });
  await loaded.construct({ builder: { api: { enabled: true } } });
  await loaded.start();
  assert.deepEqual(
    registrations.map((registration) => registration.options),
    [{ enabled: true }],
  );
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
