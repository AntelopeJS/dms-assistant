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
const SHORT_RETRY_MS = 20;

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
  /** @type {string[]} */
  const scopes = [];
  return {
    issued,
    revoked,
    scopes,
    /** @param {"read" | "read-write"} scope */
    issue: async (scope) => {
      const token = `dmsm_${issued.length + 1}`;
      issued.push(token);
      scopes.push(scope);
      return { token, expiresAt: new Date(Date.now() + ttlMs) };
    },
    /** @param {string} token */
    revoke: async (token) => {
      revoked.push(token);
    },
    aiCredential: async () => undefined,
    refreshLeadMs: leadMs,
    retryMs: SHORT_RETRY_MS,
    idleMs,
  };
}

const FrameSchema = z.looseObject({
  type: z.string(),
  token: z.string().optional(),
  scope: z.string().optional(),
});

/** @param {string} text */
function typeOf(text) {
  return FrameSchema.parse(JSON.parse(text)).type;
}

/** @param {string} text */
function tokenOf(text) {
  return FrameSchema.parse(JSON.parse(text)).token;
}

/** @param {string} text */
function scopeOf(text) {
  return FrameSchema.parse(JSON.parse(text)).scope;
}

afterEach(closeEverything);

void test("sends the sidecar a read-only member token when the stream opens, then a fresh one ahead of every frame that starts a turn (fails a relay that waits for a turn, so the chat cannot learn before it whether Analyst may act)", async () => {
  const sidecar = await startSidecar();
  const credentials = fakeCredentials();
  const { connectionId } = await openOn(sidecar, undefined, credentials);
  await waitFor(() => sidecar.received.length === 1, "the first token");
  await post(connectionId, '{"type":"hello","role":"chat"}');
  await post(connectionId, '{"type":"user_message","content":"hi"}');
  await post(connectionId, '{"type":"retry_turn","conversationId":"c"}');
  await waitFor(() => sidecar.received.length === 6, "six frames");
  assert.deepEqual(sidecar.received.map(typeOf), [
    "member_token",
    "hello",
    "member_token",
    "user_message",
    "member_token",
    "retry_turn",
  ]);
  const tokens = sidecar.received
    .filter((text) => typeOf(text) === "member_token")
    .map(tokenOf);
  assert.deepEqual(tokens, ["dmsm_1", "dmsm_2", "dmsm_3"]);
  assert.deepEqual(credentials.scopes, ["read", "read", "read"]);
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
  assert.deepEqual(sidecar.received.map(tokenOf), ["dmsm_1"]);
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
  await waitFor(() => credentials.revoked.length === 2, "the oldest revoked");
  assert.deepEqual(credentials.revoked, ["dmsm_1", "dmsm_2"]);
  opened.leave();
  await waitFor(() => credentials.revoked.length === 4, "all revoked");
  assert.deepEqual(credentials.revoked.sort(), [
    "dmsm_1",
    "dmsm_2",
    "dmsm_3",
    "dmsm_4",
  ]);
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

void test("asks for a token again after one could not be issued, until no turn has started for the idle time or the stream closes (fails a relay whose first failure ends its refreshes, and one that never stops asking)", async () => {
  const sidecar = await startSidecar();
  const credentials = fakeCredentials({ idleMs: SHORT_IDLE_MS });
  const { issue } = credentials;
  let isRefused = false;
  let refusals = 0;
  credentials.issue = async (scope) => {
    if (!isRefused) return issue(scope);
    refusals += 1;
    throw new Error("the DMS refused");
  };
  const opened = await openOn(sidecar, undefined, credentials);
  await waitFor(() => credentials.issued.length === 1, "the first token");

  isRefused = true;
  await post(opened.connectionId, '{"type":"user_message","content":"a"}');
  await waitFor(() => refusals === 2, "a second try");
  isRefused = false;
  await waitFor(
    () => sidecar.received.map(tokenOf).includes("dmsm_2"),
    "the token",
  );

  isRefused = true;
  await post(opened.connectionId, '{"type":"user_message","content":"b"}');
  await delay(2 * SHORT_IDLE_MS);
  const settled = refusals;
  await delay(SHORT_IDLE_MS);
  assert.equal(refusals, settled);

  await post(opened.connectionId, '{"type":"user_message","content":"c"}');
  const beforeClose = refusals;
  opened.leave();
  await delay(3 * SHORT_RETRY_MS);
  assert.equal(refusals, beforeClose);
});

void test("sends no token to a stream without credentials", async () => {
  const sidecar = await startSidecar();
  const { connectionId } = await openOn(sidecar);
  await post(connectionId, '{"type":"user_message","content":"hi"}');
  await waitFor(() => sidecar.received.length === 1, "the message");
  assert.deepEqual(sidecar.received.map(typeOf), ["user_message"]);
});

void test("issues read-only tokens until the sidecar asks for read-write, and read-only again once it asks for that, never showing the browser the request (fails a relay that always issues read-write)", async () => {
  const sidecar = await startSidecar();
  const credentials = fakeCredentials();
  const opened = await openOn(sidecar, undefined, credentials);
  await post(opened.connectionId, '{"type":"user_message","content":"hi"}');
  await waitFor(() => sidecar.received.length === 3, "the turn");
  const [socket] = sidecar.sockets;
  assert.ok(socket);
  socket.send('{"type":"member_token_request","scope":"read-write"}');
  await waitFor(() => credentials.issued.length === 3, "a read-write token");
  await post(opened.connectionId, '{"type":"user_message","content":"go"}');
  await waitFor(() => credentials.issued.length === 4, "the next turn");
  socket.send('{"type":"member_token_request","scope":"read"}');
  socket.send('{"type":"member_token_request","scope":"admin"}');
  await waitFor(() => credentials.issued.length === 5, "a read token");
  await delay(SETTLE_MS);
  assert.deepEqual(credentials.scopes, [
    "read",
    "read",
    "read-write",
    "read-write",
    "read",
  ]);
  const sent = sidecar.received.filter(
    (text) => typeOf(text) === "member_token",
  );
  assert.deepEqual(sent.map(scopeOf), credentials.scopes);
  assert.ok(!opened.output.text.includes("member_token_request"));
});

void test("revokes a token issued after a later one was sent, and leaves the later one in use (fails a relay that sends tokens in the order they are issued)", async () => {
  const sidecar = await startSidecar();
  const credentials = fakeCredentials();
  const { issue } = credentials;
  /** @type {() => void} */
  let release = () => undefined;
  const held = new Promise((done) => {
    release = () => done(undefined);
  });
  credentials.issue = async (scope) => {
    const issued = await issue(scope);
    if (scope === "read") await held;
    return issued;
  };
  await openOn(sidecar, undefined, credentials);
  await waitFor(() => credentials.issued.length === 1, "the read token");
  const [socket] = sidecar.sockets;
  assert.ok(socket);
  socket.send('{"type":"member_token_request","scope":"read-write"}');
  await waitFor(() => sidecar.received.length === 1, "the read-write token");
  release();
  await delay(SETTLE_MS);
  assert.deepEqual(sidecar.received.map(tokenOf), ["dmsm_2"]);
  assert.deepEqual(credentials.revoked, ["dmsm_1"]);
});

void test("issues Analyst's member tokens to the dashboard-chat client, of the scope asked for, bound to the session", async (t) => {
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
  await credentials?.issue("read");
  assert.deepEqual(grants, [
    {
      userId: "user-1",
      tenantId: "tenant-1",
      scope: "read",
      ttlMs: ANALYST_TOKEN_TTL_MS,
      sessionId: "session-1",
      client: "dashboard-chat",
    },
  ]);
});
