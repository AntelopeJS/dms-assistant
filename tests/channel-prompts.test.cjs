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
const { scheduledCredentials } = require("../dist/assistant/member-token.js");
const { openBridge } = require("../dist/channels/bridge.js");
const { createHeadlessStream } = require("../dist/channels/sse-stream.js");
const { runHeadlessTurn } = require("../dist/prompts/run.js");

const SETTLE_MS = 50;
const OWN_PROMPT = { promptId: "p-1", promptName: "Weekly sales" };

const FrameSchema = z.looseObject({
  type: z.string(),
  conversationId: z.string().optional(),
  scope: z.string().optional(),
  origin: z.unknown().optional(),
  savedPromptId: z.unknown().optional(),
  runPolicy: z.unknown().optional(),
});

/** @param {string} text */
function frameOf(text) {
  return FrameSchema.parse(JSON.parse(text));
}

/** @type {import("../dist/channels/bridge.js").SavedPromptResolver} */
async function ownPrompts(savedPromptId) {
  return savedPromptId === OWN_PROMPT.promptId ? OWN_PROMPT : undefined;
}

function fakeCredentials() {
  /** @type {string[]} */
  const scopes = [];
  /** @type {string[]} */
  const revoked = [];
  return {
    scopes,
    revoked,
    /** @param {"read" | "read-write"} scope */
    issue: async (scope) => {
      scopes.push(scope);
      return {
        token: `dmsm_${scopes.length}`,
        expiresAt: new Date(Date.now() + 60_000),
      };
    },
    /** @param {string} token */
    revoke: async (token) => {
      revoked.push(token);
    },
    aiCredential: async () => undefined,
    refreshLeadMs: 0,
    idleMs: 60_000,
    /** @type {"read" | "read-write"} */
    maxScope: "read",
  };
}

const ACTOR = {
  userId: "alice",
  name: "Alice",
  tenantId: "acme",
  isOwner: false,
  modes: ["analyst"],
  runPolicy: { maxScope: "read", isUnattended: true },
};

afterEach(closeEverything);

void test("drops an origin a browser writes on a user_message, its key escaped or not (fails a bridge that lets the browser claim a scheduled run)", async () => {
  const sidecar = await startSidecar();
  const { connectionId } = await openOn(
    sidecar,
    undefined,
    undefined,
    ownPrompts,
  );
  await post(
    connectionId,
    '{"type":"user_message","conversationId":"c","content":"a","origin":{"kind":"scheduled","promptId":"x","promptName":"y"}}',
  );
  await post(
    connectionId,
    '{"type":"user_message","conversationId":"c","content":"b","\\u006frigin":{"kind":"saved","promptId":"x","promptName":"y"}}',
  );
  await waitFor(() => sidecar.received.length === 2, "both messages");
  for (const text of sidecar.received) {
    assert.equal(frameOf(text).origin, undefined, text);
  }
});

void test("stamps the origin of a saved prompt the actor owns, and drops a savedPromptId naming any other (fails a bridge that trusts the id, or forwards it to the sidecar)", async () => {
  const sidecar = await startSidecar();
  const { connectionId } = await openOn(
    sidecar,
    undefined,
    undefined,
    ownPrompts,
  );
  await post(
    connectionId,
    '{"type":"user_message","conversationId":"c","content":"a","savedPromptId":"p-1"}',
  );
  await post(
    connectionId,
    '{"type":"user_message","conversationId":"c","content":"b","savedPromptId":"p-2"}',
  );
  await post(
    connectionId,
    '{"type":"user_message","conversationId":"c","content":"c","savedPromptId":7}',
  );
  await waitFor(() => sidecar.received.length === 3, "three messages");
  const frames = sidecar.received.map(frameOf);
  assert.deepEqual(frames[0].origin, { kind: "saved", ...OWN_PROMPT });
  assert.equal(frames[0].content, "a");
  assert.equal(frames[1].origin, undefined);
  assert.equal(frames[2].origin, undefined);
  for (const frame of frames) assert.equal(frame.savedPromptId, undefined);
});

void test("forwards every other frame byte for byte, even one holding the word origin (fails a bridge that re-encodes frames it does not stamp)", async () => {
  const sidecar = await startSidecar();
  const { connectionId } = await openOn(
    sidecar,
    undefined,
    undefined,
    ownPrompts,
  );
  const frames = [
    '{"type":"queue_enqueue","conversationId":"c","item":{"id":"1","content":"the origin of sales"}}',
    '{ "type" : "user_message", "conversationId":"c","content":"no stamp here"}',
  ];
  for (const frame of frames) await post(connectionId, frame);
  await waitFor(() => sidecar.received.length === 2, "both frames");
  assert.deepEqual(sidecar.received, frames);
});

void test("names the actor's run policy on the actor frame only when it has one (fails a bridge that drops the policy, so a scheduled run could ask for read-write)", async () => {
  const sidecar = await startSidecar();
  await openOn(sidecar);
  const socket = await sidecar.connect();
  openBridge({
    actor: ACTOR,
    socket,
    stream: createHeadlessStream(() => undefined),
    onOpened: () => undefined,
    onClosed: () => undefined,
  });
  await waitFor(() => sidecar.actors.length === 2, "both actors");
  assert.equal(sidecar.actors[0].runPolicy, undefined);
  assert.deepEqual(sidecar.actors[1].runPolicy, ACTOR.runPolicy);
});

void test("keeps tokens read-only for credentials capped at read, whatever the sidecar asks (fails a relay that lets a scheduled run's sidecar widen its scope)", async () => {
  const sidecar = await startSidecar();
  const credentials = fakeCredentials();
  await openOn(sidecar, undefined, credentials);
  await waitFor(() => credentials.scopes.length === 1, "the first token");
  const [socket] = sidecar.sockets;
  socket.send('{"type":"member_token_request","scope":"read-write"}');
  await delay(SETTLE_MS);
  assert.deepEqual(credentials.scopes, ["read"]);
});

void test("issues a scheduled run's tokens to the scheduled-prompt client, bound to its own session and capped at read", async (t) => {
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
  const credentials = scheduledCredentials(
    { userId: "alice", tenantId: "acme" },
    "session-9",
  );
  await credentials.issue("read");
  assert.equal(credentials.maxScope, "read");
  assert.deepEqual(grants, [
    {
      userId: "alice",
      tenantId: "acme",
      scope: "read",
      ttlMs: 15 * 60_000,
      sessionId: "session-9",
      client: "scheduled-prompt",
    },
  ]);
});

/**
 * A sidecar that ends the turn of every user_message it gets with `type`.
 *
 * @param {"run_done" | "run_error"} type
 */
function endingSidecar(type) {
  return startSidecar((socket) => {
    socket.on("message", (data) => {
      const frame = frameOf(Buffer.concat([data].flat()).toString("utf8"));
      if (frame.type !== "user_message") return;
      socket.send(
        JSON.stringify({ type: "run_done", conversationId: "another" }),
      );
      socket.send(
        JSON.stringify({ type, conversationId: frame.conversationId }),
      );
    });
  });
}

const JOB = {
  promptId: "p-1",
  promptName: "Weekly sales",
  text: "Summarise sales",
};

void test("runs a scheduled prompt as one turn of a new conversation, stamped scheduled, and settles on that conversation's run_done, revoking its tokens (fails a run that ends on another conversation's event, or leaves tokens live)", async () => {
  const sidecar = await endingSidecar("run_done");
  const credentials = fakeCredentials();
  const result = await runHeadlessTurn(
    JOB,
    ACTOR,
    credentials,
    new AbortController().signal,
    {
      connect: sidecar.connect,
      timeoutMs: 5_000,
    },
  );
  assert.equal(result.kind, "completed");
  const frames = sidecar.received
    .map(frameOf)
    .filter((frame) => frame.type !== "member_token");
  assert.deepEqual(
    frames.map((frame) => frame.type),
    ["hello", "user_message"],
  );
  assert.equal(frames[0].conversationId, result.conversationId);
  assert.equal(frames[1].conversationId, result.conversationId);
  assert.deepEqual(frames[1].origin, { kind: "scheduled", ...OWN_PROMPT });
  await waitFor(
    () => credentials.revoked.length === credentials.scopes.length,
    "every token revoked",
  );
  assert.ok(credentials.scopes.every((scope) => scope === "read"));
});

void test("fails a scheduled run on the turn's run_error, on the timeout and on an abort (fails a run that waits forever, or counts an error as done)", async () => {
  const erroring = await endingSidecar("run_error");
  const errored = await runHeadlessTurn(
    JOB,
    ACTOR,
    fakeCredentials(),
    new AbortController().signal,
    {
      connect: erroring.connect,
      timeoutMs: 5_000,
    },
  );
  assert.equal(errored.kind, "failed");
  const silent = await startSidecar();
  const timedOut = await runHeadlessTurn(
    JOB,
    ACTOR,
    fakeCredentials(),
    new AbortController().signal,
    {
      connect: silent.connect,
      timeoutMs: SETTLE_MS,
    },
  );
  assert.equal(timedOut.kind, "failed");
  const abort = new AbortController();
  const aborted = runHeadlessTurn(JOB, ACTOR, fakeCredentials(), abort.signal, {
    connect: silent.connect,
    timeoutMs: 5_000,
  });
  abort.abort();
  assert.equal((await aborted).kind, "failed");
  const unreachable = await runHeadlessTurn(
    JOB,
    ACTOR,
    fakeCredentials(),
    new AbortController().signal,
    {
      connect: () => Promise.reject(new Error("down")),
      timeoutMs: 5_000,
    },
  );
  assert.deepEqual(unreachable, { kind: "failed" });
});

/**
 * A scheduler whose one due run is a real headless turn as Alice, over
 * `connect`, with Alice's prompt in acme due now.
 *
 * @param {() => Promise<import("ws").WebSocket>} connect
 */
async function schedulerRunningTurns(connect) {
  const { createPromptScheduler } = require("../dist/prompts/scheduler.js");
  const {
    memoryLeaseStore,
    memoryPromptStore,
  } = require("./helpers/prompt-store.cjs");
  const now = new Date("2026-01-15T10:17:00Z");
  const store = memoryPromptStore();
  await store.insert({
    _id: "p-1",
    revision: "r-1",
    ownerId: "alice",
    name: "Weekly sales",
    text: "Summarise sales",
    schedule: {
      frequency: "hourly",
      minute: 0,
      timeZone: "UTC",
      state: "active",
      runningSince: null,
    },
    nextRunAt: new Date("2026-01-15T10:00:00Z"),
    createdAt: now,
    updatedAt: now,
  });
  /** @type {unknown[]} */
  const notices = [];
  /** @type {Promise<unknown>[]} */
  const turns = [];
  const scheduler = createPromptScheduler({
    lease: memoryLeaseStore(),
    tenantIds: async () => ["acme"],
    storeFor: () => store,
    run: (job, signal) => {
      const turn = runHeadlessTurn(job, ACTOR, fakeCredentials(), signal, {
        connect,
        timeoutMs: 60_000,
      });
      turns.push(turn);
      return turn;
    },
    notify: async (_target, notice) => {
      notices.push(notice);
    },
    now: () => now,
    holderId: "leader",
  });
  return { scheduler, store, notices, turns };
}

void test("a scheduled run still connecting when its creator is erased never sends its user_message, and records and tells nothing (fails an erasure that lets the run open a conversation after it)", async () => {
  const sidecar = await startSidecar();
  /** @type {(value?: unknown) => void} */
  let release = () => undefined;
  const connecting = new Promise((resolve) => {
    release = resolve;
  });
  const { scheduler, store, notices, turns } = await schedulerRunningTurns(
    async () => {
      await connecting;
      return sidecar.connect();
    },
  );
  await scheduler.tick();
  assert.equal(turns.length, 1);
  const claimed = await store.get("p-1");
  const erasing = scheduler.abortRunsOf("alice", ["acme"]);
  release();
  await erasing;
  await delay(SETTLE_MS);
  assert.deepEqual(
    sidecar.received.map(frameOf).map((frame) => frame.type),
    [],
  );
  assert.deepEqual(notices, []);
  assert.deepEqual(await store.get("p-1"), claimed);
  await scheduler.stop();
});

void test("a scheduled turn running when its creator is erased ends before the erasure goes on, its socket closed (fails an erasure that leaves the turn running into the sidecar's erase)", async () => {
  const sidecar = await startSidecar();
  const { scheduler, notices, turns } = await schedulerRunningTurns(
    sidecar.connect,
  );
  await scheduler.tick();
  await waitFor(
    () => sidecar.received.map(frameOf).some((f) => f.type === "user_message"),
    "the user_message",
  );
  await scheduler.abortRunsOf("alice", ["acme"]);
  assert.equal((await turns[0]).kind, "failed");
  await waitFor(() => sidecar.closed === 1, "the run's socket closed");
  assert.deepEqual(notices, []);
  await scheduler.stop();
});
