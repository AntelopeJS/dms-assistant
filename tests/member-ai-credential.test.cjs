const assert = require("node:assert/strict");
const { afterEach, test } = require("node:test");
const { z } = require("zod");
const { Logging } = require("@antelopejs/interface-core/logging");
const {
  closeEverything,
  delay,
  openOn,
  post,
  startSidecar,
  waitFor,
} = require("./helpers/channels.cjs");
const dmsAi = require("../dist/dms-ai.js");
const runtimeMode = require("../dist/runtime-mode.js");
const {
  analystCredentials,
  scheduledCredentials,
} = require("../dist/assistant/member-token.js");

const SECRET = "sk-ant-member-secret";
const SETTLE_MS = 50;
const CLAUDE_CREDENTIAL = {
  provider: "claude",
  kind: "oauth-token",
  secret: SECRET,
};

const FrameSchema = z.looseObject({
  type: z.string(),
  credential: z.unknown().optional(),
});

/** @param {string} text */
function frameOf(text) {
  return FrameSchema.parse(JSON.parse(text));
}

/**
 * Credentials whose member token is a constant and whose agent credential is `aiCredential`.
 *
 * @param {() => Promise<unknown>} aiCredential
 */
function credentialsWith(aiCredential) {
  return {
    issue: async () => ({
      token: "dmsm_1",
      expiresAt: new Date(Date.now() + 1e6),
    }),
    revoke: async () => undefined,
    aiCredential,
    refreshLeadMs: 0,
    idleMs: 1e6,
  };
}

/** @param {{ received: string[] }} sidecar */
function aiFrames(sidecar) {
  return sidecar.received
    .map(frameOf)
    .filter((frame) => frame.type === "member_ai_credential");
}

afterEach(async () => {
  await closeEverything();
  dmsAi.setDmsAiPort(undefined);
});

void test("sends the member's credential when the stream opens and before each turn, ahead of the turn's own frame (fails a relay that sends it once, or after the turn)", async () => {
  const sidecar = await startSidecar();
  const { connectionId } = await openOn(
    sidecar,
    undefined,
    credentialsWith(async () => CLAUDE_CREDENTIAL),
  );
  await waitFor(() => aiFrames(sidecar).length === 1, "the opening frame");
  await post(connectionId, '{"type":"user_message","content":"hi"}');
  await post(connectionId, '{"type":"retry_turn","conversationId":"c"}');
  await waitFor(() => sidecar.received.length >= 7, "both turns");
  const types = sidecar.received.map((text) => frameOf(text).type);
  assert.equal(aiFrames(sidecar).length, 3);
  for (const turn of ["user_message", "retry_turn"]) {
    const at = types.indexOf(turn);
    assert.ok(
      types.slice(0, at).filter((t) => t === "member_ai_credential").length >=
        1,
    );
  }
  assert.deepEqual(aiFrames(sidecar)[0].credential, CLAUDE_CREDENTIAL);
});

void test("passes a Codex credential's account id through to the sidecar (fails a relay that rebuilds the frame without it)", async () => {
  const credential = {
    provider: "codex",
    accessToken: "at-secret",
    expiresAt: 1_900_000_000_000,
    accountId: "acct-1",
  };
  const sidecar = await startSidecar();
  await openOn(
    sidecar,
    undefined,
    credentialsWith(async () => credential),
  );
  await waitFor(() => aiFrames(sidecar).length === 1, "the frame");
  assert.deepEqual(aiFrames(sidecar)[0].credential, credential);
});

void test("sends null when the member linked nothing, so a turn cannot reuse an earlier credential (fails a relay that sends no frame for an unlinked member)", async () => {
  const sidecar = await startSidecar();
  await openOn(
    sidecar,
    undefined,
    credentialsWith(async () => null),
  );
  await waitFor(() => aiFrames(sidecar).length === 1, "the frame");
  assert.deepEqual(aiFrames(sidecar)[0], {
    type: "member_ai_credential",
    credential: null,
  });
});

void test("sends nothing where the turns do not run on the member's credential (fails a relay that always sends one)", async () => {
  const sidecar = await startSidecar();
  const { connectionId } = await openOn(
    sidecar,
    undefined,
    credentialsWith(async () => undefined),
  );
  await post(connectionId, '{"type":"user_message","content":"hi"}');
  await waitFor(() => sidecar.received.length >= 2, "the turn");
  await delay(SETTLE_MS);
  assert.deepEqual(aiFrames(sidecar), []);
});

void test("sends null and logs no secret when the credential cannot be read (fails a relay that logs the error or keeps the last credential)", async (t) => {
  /** @type {unknown[][]} */
  const logged = [];
  t.mock.method(Logging, "Warn", (/** @type {unknown[]} */ ...args) => {
    logged.push(args);
  });
  const sidecar = await startSidecar();
  await openOn(
    sidecar,
    undefined,
    credentialsWith(async () => {
      throw new Error(`vault refused ${SECRET}`);
    }),
  );
  await waitFor(() => aiFrames(sidecar).length === 1, "the frame");
  assert.equal(aiFrames(sidecar)[0].credential, null);
  assert.ok(logged.length > 0);
  assert.ok(!JSON.stringify(logged).includes(SECRET));
});

void test("drops a member_ai_credential frame posted by the browser, even escaped (fails a bridge that forwards it)", async () => {
  const sidecar = await startSidecar();
  const { connectionId } = await openOn(
    sidecar,
    undefined,
    credentialsWith(async () => undefined),
  );
  const forged = [
    '{"type":"member_ai_credential","credential":null}',
    '{"type":"member_ai_\\u0063redential","credential":{"provider":"claude","kind":"api-key","secret":"x"}}',
  ];
  for (const frame of forged) {
    assert.equal((await post(connectionId, frame)).getStatus(), 204);
  }
  await delay(SETTLE_MS);
  assert.deepEqual(aiFrames(sidecar), []);
});

/**
 * @param {{ subscription: "member" | "server" }} mode
 * @param {unknown} linked
 */
async function readCredential({ subscription }, linked) {
  /** @type {unknown[]} */
  const reads = [];
  dmsAi.setDmsAiPort({
    getConfig: async () => ({ analyst: "data", actions: false, subscription }),
    getMemberCredential: async (userId, tenantId) => {
      reads.push([userId, tenantId]);
      return linked;
    },
    getMemberState: async () => ({ read: "data", act: false, subscription }),
    myAgentsPath: "/me/agents",
  });
  const credentials = analystCredentials(
    {
      userId: "user-1",
      name: "Ada",
      tenantId: "tenant-1",
      isOwner: false,
      modes: ["analyst"],
    },
    "session-1",
  );
  assert.ok(credentials);
  return { credential: await credentials.aiCredential(), reads };
}

void test("reads the member's credential from the DMS in production under member subscriptions only (fails a read in development or under a server subscription, which would hand a member's credential to a machine turn)", async (t) => {
  /** @type {boolean} */
  let development = false;
  t.mock.method(runtimeMode, "isDevelopment", async () => development);
  const member = await readCredential(
    { subscription: "member" },
    CLAUDE_CREDENTIAL,
  );
  assert.deepEqual(member.credential, CLAUDE_CREDENTIAL);
  assert.deepEqual(member.reads, [["user-1", "tenant-1"]]);
  const unlinked = await readCredential({ subscription: "member" }, undefined);
  assert.equal(unlinked.credential, null);
  const server = await readCredential(
    { subscription: "server" },
    CLAUDE_CREDENTIAL,
  );
  assert.equal(server.credential, undefined);
  assert.deepEqual(server.reads, []);
  development = true;
  const machine = await readCredential(
    { subscription: "member" },
    CLAUDE_CREDENTIAL,
  );
  assert.equal(machine.credential, undefined);
  assert.deepEqual(machine.reads, []);
});

void test("reads a scheduled run's credential as its creator's, under the same rule as their chat (fails a scheduled run that sends none, so its turn would run on the server's subscription)", async (t) => {
  t.mock.method(runtimeMode, "isDevelopment", async () => false);
  /** @type {unknown[]} */
  const reads = [];
  dmsAi.setDmsAiPort({
    getConfig: async () => ({
      analyst: "data",
      actions: false,
      subscription: "member",
    }),
    getMemberCredential: async (userId, tenantId) => {
      reads.push([userId, tenantId]);
      return CLAUDE_CREDENTIAL;
    },
    getMemberState: async () => ({
      read: "data",
      act: false,
      subscription: "member",
    }),
    myAgentsPath: "/me/agents",
  });
  const credentials = scheduledCredentials(
    { userId: "creator-1", tenantId: "tenant-1" },
    "session-1",
  );
  assert.deepEqual(await credentials.aiCredential(), CLAUDE_CREDENTIAL);
  assert.deepEqual(reads, [["creator-1", "tenant-1"]]);
});
