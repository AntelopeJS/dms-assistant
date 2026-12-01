const assert = require("node:assert/strict");
const { afterEach, test } = require("node:test");
const { z } = require("zod");
const {
  closeEverything,
  delay,
  openOn,
  post,
  startSidecar,
  waitFor,
} = require("./helpers/channels.cjs");

const auth = require("@antelopejs/interface-dms/auth");
const { analystCredentials } = require("../dist/assistant/member-token.js");
const { ANALYST_TOKEN_TTL_MS } = require("../dist/constants/assistant.js");

const SETTLE_MS = 50;
const SHORT_TTL_MS = 60;
const SHORT_LEAD_MS = 40;
const SHORT_IDLE_MS = 150;

/**
 * Credentials that issue numbered tokens living `ttlMs`, refreshed `leadMs`
 * before they expire until `idleMs` pass without a turn, and record what is
 * revoked.
 *
 * @param {{ ttlMs?: number, leadMs?: number, idleMs?: number }} [timing]
 */
function fakeCredentials({
  ttlMs = ANALYST_TOKEN_TTL_MS,
  leadMs = 0,
  idleMs = ANALYST_TOKEN_TTL_MS,
} = {}) {
  /** @type {string[]} */
  const issued = [];
  /** @type {string[]} */
  const revoked = [];
  return {
    issued,
    revoked,
    issue: async () => {
      const token = `dmsm_${issued.length + 1}`;
      issued.push(token);
      return { token, expiresAt: new Date(Date.now() + ttlMs) };
    },
    /** @param {string} token */
    revoke: async (token) => {
      revoked.push(token);
    },
    refreshLeadMs: leadMs,
    idleMs,
  };
}

const FrameSchema = z.looseObject({
  type: z.string(),
  token: z.string().optional(),
});

/** @param {string} text */
function typeOf(text) {
  return FrameSchema.parse(JSON.parse(text)).type;
}

/** @param {string} text */
function tokenOf(text) {
  return FrameSchema.parse(JSON.parse(text)).token;
}

afterEach(closeEverything);

void test("sends the sidecar a fresh member token ahead of every frame that starts a turn", async () => {
  const sidecar = await startSidecar();
  const credentials = fakeCredentials();
  const { connectionId } = await openOn(sidecar, undefined, credentials);
  await post(connectionId, '{"type":"hello","role":"chat"}');
  await post(connectionId, '{"type":"user_message","content":"hi"}');
  await post(connectionId, '{"type":"retry_turn","conversationId":"c"}');
  await waitFor(() => sidecar.received.length === 5, "five frames");
  assert.deepEqual(sidecar.received.map(typeOf), [
    "hello",
    "member_token",
    "user_message",
    "member_token",
    "retry_turn",
  ]);
  const tokens = sidecar.received
    .filter((text) => typeOf(text) === "member_token")
    .map(tokenOf);
  assert.deepEqual(tokens, ["dmsm_1", "dmsm_2"]);
});

void test("drops a member token frame posted by the browser, even escaped", async () => {
  const sidecar = await startSidecar();
  const { connectionId } = await openOn(sidecar, undefined, fakeCredentials());
  const forged = [
    '{"type":"member_token","token":"dmsm_forged"}',
    '{"type":"\\u006dember_token","token":"dmsm_forged"}',
  ];
  for (const frame of forged) {
    assert.equal((await post(connectionId, frame)).getStatus(), 204);
  }
  await delay(SETTLE_MS);
  assert.deepEqual(sidecar.received, []);
});

void test("keeps the current token and the one it replaced live, revoking older ones, and revokes the rest on close", async () => {
  const sidecar = await startSidecar();
  const credentials = fakeCredentials();
  const opened = await openOn(sidecar, undefined, credentials);
  for (const content of ["a", "b", "c"]) {
    await post(
      opened.connectionId,
      JSON.stringify({ type: "user_message", content }),
    );
  }
  await waitFor(() => credentials.revoked.length === 1, "the oldest revoked");
  assert.deepEqual(credentials.revoked, ["dmsm_1"]);
  opened.leave();
  await waitFor(() => credentials.revoked.length === 3, "all revoked");
  assert.deepEqual(credentials.revoked.sort(), ["dmsm_1", "dmsm_2", "dmsm_3"]);
});

void test("sends a fresh token before the last expires, and stops once no turn has started for the idle time", async () => {
  const sidecar = await startSidecar();
  const credentials = fakeCredentials({
    ttlMs: SHORT_TTL_MS,
    leadMs: SHORT_LEAD_MS,
    idleMs: SHORT_IDLE_MS,
  });
  const { connectionId } = await openOn(sidecar, undefined, credentials);
  await post(connectionId, '{"type":"user_message","content":"hi"}');
  await waitFor(() => credentials.issued.length >= 2, "a refresh");
  await delay(SHORT_IDLE_MS + SHORT_TTL_MS);
  const settled = credentials.issued.length;
  await delay(SHORT_IDLE_MS);
  assert.equal(credentials.issued.length, settled);
  assert.ok(settled < SHORT_IDLE_MS);
});

void test("sends no token to a stream without credentials", async () => {
  const sidecar = await startSidecar();
  const { connectionId } = await openOn(sidecar);
  await post(connectionId, '{"type":"user_message","content":"hi"}');
  await waitFor(() => sidecar.received.length === 1, "the message");
  assert.deepEqual(sidecar.received.map(typeOf), ["user_message"]);
});

void test("issues Analyst's member tokens to the dashboard-chat client, read-write, bound to the session", async (t) => {
  /** @type {unknown[]} */
  const grants = [];
  t.mock.method(
    auth,
    "issueMemberToken",
    async (/** @type {unknown} */ grant) => {
      grants.push(grant);
      return { token: "dmsm_1", expiresAt: new Date() };
    },
  );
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
  await credentials?.issue();
  assert.deepEqual(grants, [
    {
      userId: "user-1",
      tenantId: "tenant-1",
      scope: "read-write",
      ttlMs: ANALYST_TOKEN_TTL_MS,
      sessionId: "session-1",
      client: "dashboard-chat",
    },
  ]);
});
