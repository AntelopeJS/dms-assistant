const assert = require("node:assert/strict");
const { afterEach, test } = require("node:test");
const { loadModule } = require("./helpers/load-module.cjs");
const { setDmsAiPort } = require("../dist/dms-ai.js");
const { pagesEnvironment } = require("../dist/pages/environment.js");

/** @type {(() => void)[]} */
const restores = [];

afterEach(() => {
  for (const restore of restores.splice(0)) restore();
  setDmsAiPort(undefined);
});

/**
 * @param {{ analyst: false | "structure" | "data", subscription?: "member" | "server" }} dms
 * @param {{ dev: boolean }} runtime
 */
function loadWith({ analyst, subscription = "member" }, { dev }) {
  setDmsAiPort({
    getConfig: async () => ({ analyst, actions: false, subscription }),
    getMemberCredential: async () => undefined,
    getMemberState: async () => ({ read: analyst, act: false, subscription }),
    myAgentsPath: "/me/agents",
  });
  const module = loadModule({ dev });
  restores.push(module.restore);
  return module;
}

void test("loads nothing in production when the DMS has the assistant off (fails a module that registers its pages, routes, permission, frontend or sidecar anyway)", async () => {
  const { loaded, records } = loadWith({ analyst: false }, { dev: false });
  await loaded.construct({ provider: "codex" });
  await loaded.start();
  await loaded.destroy();
  assert.deepEqual(records.imported, []);
  assert.deepEqual(records.permissions, []);
  assert.deepEqual(records.registrations, []);
  assert.deepEqual(records.sidecars, []);
  assert.deepEqual(records.builders, []);
});

void test("loads nothing in production when the DMS has no AI subpath (fails a module that treats a missing subpath as the assistant on)", async () => {
  const { loaded, records } = loadWith({ analyst: "data" }, { dev: false });
  setDmsAiPort(undefined);
  await loaded.construct(undefined);
  await loaded.start();
  assert.deepEqual(records.imported, []);
  assert.deepEqual(records.registrations, []);
  assert.deepEqual(records.sidecars, []);
});

void test("loads in production when the DMS has the assistant on, importing its pages and routes only then (fails a module that registers them at load)", async () => {
  const { loaded, records } = loadWith(
    { analyst: "structure", subscription: "server" },
    { dev: false },
  );
  assert.deepEqual(records.imported, []);
  await loaded.construct(undefined);
  assert.deepEqual(records.imported, ["pages", "routes"]);
  await loaded.start();
  assert.equal(records.registrations.length, 1);
  assert.equal(records.sidecars.length, 1);
  assert.deepEqual(pagesEnvironment(), {
    development: false,
    subscription: "server",
  });
});

void test("loads in development whatever the DMS says, on the machine's own subscription (fails a module that gates development on the DMS)", async () => {
  const { loaded, records } = loadWith(
    { analyst: false, subscription: "server" },
    { dev: true },
  );
  await loaded.construct(undefined);
  await loaded.start();
  assert.deepEqual(records.imported, ["pages", "routes"]);
  assert.equal(records.sidecars.length, 1);
  assert.deepEqual(pagesEnvironment(), {
    development: true,
    subscription: "machine",
  });
});

void test("withdraws the permission on destroy only when start registered it (fails a destroy that unregisters what was never registered)", async () => {
  const { loaded, records } = loadWith({ analyst: "data" }, { dev: false });
  await loaded.construct(undefined);
  await loaded.destroy();
  assert.deepEqual(records.permissions, []);
  await loaded.construct(undefined);
  await loaded.start();
  await loaded.destroy();
  assert.deepEqual(records.permissions, ["register", "unregister"]);
});

void test("spawns a production sidecar with the profile of the config and the DMS subscription, and a development one with none (fails a profile built from defaults, or sent in development)", async () => {
  const production = loadWith(
    { analyst: "data", subscription: "server" },
    { dev: false },
  );
  await production.loaded.construct({
    provider: "codex",
    model: "gpt-5",
    thinking: "high",
    unansweredRequests: { denyAfterMinutes: 30, notify: false },
  });
  await production.loaded.start();
  assert.deepEqual(production.records.sidecars[0].productionProfile, {
    subscription: "server",
    provider: "codex",
    model: "gpt-5",
    thinking: "high",
    requestTimeoutMinutes: 30,
    notifyRequests: false,
  });
  const development = loadWith({ analyst: "data" }, { dev: true });
  await development.loaded.construct({ provider: "codex" });
  await development.loaded.start();
  assert.equal(
    Object.hasOwn(development.records.sidecars[0], "productionProfile"),
    false,
  );
});

void test("stops a production server subscription that names another agent than Claude or Codex, and starts the rest (fails a production start on an ACP agent, a refusal in development or under members' subscriptions, or a refusal of Codex)", async () => {
  const refused = loadWith(
    { analyst: "data", subscription: "server" },
    { dev: false },
  );
  await assert.rejects(
    refused.loaded.construct({ provider: "gemini" }),
    /supports only Claude or Codex \(dmsAssistant\.provider\)/,
  );
  assert.deepEqual(refused.records.imported, []);
  for (const [dms, runtime, provider] of [
    [{ analyst: "data", subscription: "server" }, { dev: false }, "codex"],
    [{ analyst: "data", subscription: "member" }, { dev: false }, "gemini"],
    [{ analyst: "data", subscription: "server" }, { dev: true }, "gemini"],
  ]) {
    const { loaded, records } = loadWith(dms, runtime);
    await loaded.construct({ provider });
    assert.deepEqual(records.imported, ["pages", "routes"]);
  }
});
