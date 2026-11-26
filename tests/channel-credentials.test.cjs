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

const {
  ANALYST_TOKEN_REFRESH_LEAD_MS,
  ANALYST_TOKEN_TTL_MS,
} = require("../dist/constants/assistant.js");

const SETTLE_MS = 50;
const REFRESH_AFTER_MS = 30;

/**
 * Credentials that issue numbered tokens living `ttlMs`, and record what is revoked.
 *
 * @param {number} [ttlMs]
 */
function fakeCredentials(ttlMs = ANALYST_TOKEN_TTL_MS) {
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

void test("revokes every token the stream was given once the browser leaves", async () => {
  const sidecar = await startSidecar();
  const credentials = fakeCredentials();
  const opened = await openOn(sidecar, undefined, credentials);
  await post(opened.connectionId, '{"type":"user_message","content":"a"}');
  await post(opened.connectionId, '{"type":"user_message","content":"b"}');
  opened.leave();
  await waitFor(() => credentials.revoked.length === 2, "both revoked");
  assert.deepEqual(credentials.revoked.sort(), ["dmsm_1", "dmsm_2"]);
});

void test("sends a fresh token before the last expires while the stream stays open", async () => {
  const sidecar = await startSidecar();
  const credentials = fakeCredentials(
    ANALYST_TOKEN_REFRESH_LEAD_MS + REFRESH_AFTER_MS,
  );
  const { connectionId } = await openOn(sidecar, undefined, credentials);
  await post(connectionId, '{"type":"user_message","content":"hi"}');
  await waitFor(() => credentials.issued.length >= 2, "a refresh");
  const tokens = sidecar.received.filter(
    (text) => typeOf(text) === "member_token",
  );
  assert.ok(tokens.length >= 2);
});

void test("sends no token to a stream without credentials", async () => {
  const sidecar = await startSidecar();
  const { connectionId } = await openOn(sidecar);
  await post(connectionId, '{"type":"user_message","content":"hi"}');
  await waitFor(() => sidecar.received.length === 1, "the message");
  assert.deepEqual(sidecar.received.map(typeOf), ["user_message"]);
});
