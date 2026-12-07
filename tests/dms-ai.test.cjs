const assert = require("node:assert/strict");
const { afterEach, test } = require("node:test");
const dmsAi = require("../dist/dms-ai.js");
const { interceptRequire } = require("./helpers/intercept-require.cjs");

const SPECIFIER = "@antelopejs/interface-dms/ai";
const CONFIG = { analyst: "data", actions: true, subscription: "server" };
const STATE = { read: "data", act: true, subscription: "server" };
const MY_AGENTS = "/settings/user/ai-agents";
/** What the DMS's AI subpath exports, under its own names. */
const EXPORTS = {
  GetAiConfig: async () => CONFIG,
  GetMemberAiCredential: async () => undefined,
  GetMemberAiState: async () => STATE,
  MY_AI_AGENTS_PATH: "/me/agents",
};
const PORT = {
  getConfig: async () => CONFIG,
  getMemberCredential: async () => undefined,
  getMemberState: async () => STATE,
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
  const port = await loadFrom(EXPORTS);
  assert.equal(port?.myAgentsPath, "/me/agents");
  assert.deepEqual(await dmsAi.readDmsAiConfig(), CONFIG);
  assert.deepEqual(await dmsAi.readMemberState("u", "t"), STATE);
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
  assert.equal(await dmsAi.readMyAgentsPath(), MY_AGENTS);
});

void test("refuses a subpath that lacks an export of the port (fails an adapter that trusts any export)", async () => {
  const { GetMemberAiState: _omitted, ...incomplete } = EXPORTS;
  assert.equal(await loadFrom(incomplete), undefined);
  assert.equal(await loadFrom({ ...EXPORTS, MY_AI_AGENTS_PATH: 3 }), undefined);
});

void test("uses the injected port in place of the import, until it is cleared", async () => {
  dmsAi.setDmsAiPort(PORT);
  assert.deepEqual(await dmsAi.readMemberState("u", "t"), STATE);
  dmsAi.setDmsAiPort(undefined);
  assert.equal(await dmsAi.readMemberState("u", "t"), undefined);
});
