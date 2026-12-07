const assert = require("node:assert/strict");
const { afterEach, test } = require("node:test");
const dmsAi = require("../dist/dms-ai.js");
const { interceptRequire } = require("./helpers/intercept-require.cjs");

const SPECIFIER = "@antelopejs/interface-dms/ai";
const PORT = {
  getConfig: () => ({ analyst: "data", actions: true, subscription: "server" }),
  getMemberCredential: async () => undefined,
  getMemberState: async () => ({
    read: "data",
    act: true,
    subscription: "server",
  }),
  myAgentsPath: "/me/agents",
};

afterEach(() => dmsAi.setDmsAiPort(undefined));

/**
 * @param {unknown} imported - What the DMS's AI subpath exports.
 * @returns {Promise<Awaited<ReturnType<typeof dmsAi.loadDmsAi>>>}
 */
async function loadFrom(imported) {
  const restore = interceptRequire({ [SPECIFIER]: imported }, false, module);
  try {
    dmsAi.setDmsAiPort(undefined);
    return await dmsAi.loadDmsAi();
  } finally {
    restore();
  }
}

void test("reads the DMS's AI subpath through the port (fails an adapter that never imports it)", async () => {
  const port = await loadFrom(PORT);
  assert.equal(port?.myAgentsPath, "/me/agents");
  assert.deepEqual(await dmsAi.readDmsAiConfig(), PORT.getConfig());
  assert.equal(await dmsAi.readMyAgentsPath(), "/me/agents");
});

void test("says the assistant is off, with no member credential and no state, while the DMS has no AI subpath (fails an adapter that throws or turns the assistant on)", async () => {
  assert.equal(await dmsAi.loadDmsAi(), undefined);
  assert.deepEqual(await dmsAi.readDmsAiConfig(), {
    analyst: false,
    actions: false,
    subscription: "member",
  });
  assert.equal(await dmsAi.readMemberCredential("u", "t"), undefined);
  assert.equal(await dmsAi.readMemberState("u", "t"), undefined);
  assert.equal(await dmsAi.readMyAgentsPath(), "");
});

void test("refuses a subpath that lacks a member of the port (fails an adapter that trusts any export)", async () => {
  const { getMemberState: _omitted, ...incomplete } = PORT;
  assert.equal(await loadFrom(incomplete), undefined);
  assert.equal(await loadFrom({ ...PORT, myAgentsPath: 3 }), undefined);
});

void test("uses the injected port in place of the import, until it is cleared", async () => {
  dmsAi.setDmsAiPort(PORT);
  assert.deepEqual(await dmsAi.readMemberState("u", "t"), {
    read: "data",
    act: true,
    subscription: "server",
  });
  dmsAi.setDmsAiPort(undefined);
  assert.equal(await dmsAi.readMemberState("u", "t"), undefined);
});
