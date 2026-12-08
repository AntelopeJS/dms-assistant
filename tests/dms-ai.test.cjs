const assert = require("node:assert/strict");
const { afterEach, test } = require("node:test");
const dmsAi = require("../dist/dms-ai.js");

const CONFIG = { analyst: "data", actions: true, subscription: "server" };
const STATE = { read: "data", act: true, subscription: "server" };
const CREDENTIAL = { provider: "claude", kind: "api-key", secret: "sk-ant-x" };
const PORT = {
  getConfig: async () => CONFIG,
  getMemberCredential: async (/** @type {string} */ user) =>
    user === "linked" ? CREDENTIAL : undefined,
  getMemberState: async () => STATE,
  myAgentsPath: "/me/agents",
};

afterEach(() => dmsAi.setDmsAiPort(undefined));

void test("answers every read from the injected port (fails an adapter that reads the DMS around the port)", async () => {
  dmsAi.setDmsAiPort(PORT);
  assert.deepEqual(await dmsAi.readDmsAiConfig(), CONFIG);
  assert.deepEqual(await dmsAi.readMemberState("u", "t"), STATE);
  assert.deepEqual(await dmsAi.readMemberCredential("linked", "t"), CREDENTIAL);
  assert.equal(await dmsAi.readMemberCredential("other", "t"), undefined);
  assert.equal(dmsAi.readMyAgentsPath(), "/me/agents");
});

void test("restores the DMS's own port once the injected one is cleared (fails a seam that keeps the fake)", async () => {
  dmsAi.setDmsAiPort(PORT);
  dmsAi.setDmsAiPort(undefined);
  assert.equal(dmsAi.readMyAgentsPath(), "/settings/user/ai-agents");
});
