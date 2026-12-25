const assert = require("node:assert/strict");
const http = require("node:http");
const { Readable } = require("node:stream");
const { afterEach, test } = require("node:test");
const {
  ControllerMeta,
  HTTPResult,
  computeParameter,
} = require("@antelopejs/interface-api");
const {
  GetMetadata,
  ImplementInterface,
} = require("@antelopejs/interface-core");
const auth = require("@antelopejs/interface-dms/auth");
const { z } = require("zod");
const {
  ANALYST_RIGHTS,
  INTRUDER,
  OWNER,
  STEADY_RIGHTS,
  actorOf,
  closeEverything,
  delay,
  fakeContext,
  openOn,
  startSidecar,
  waitFor,
} = require("./helpers/channels.cjs");
const { installRequireMocks } = require("./helpers/require-mocks.cjs");

const { openBridge } = require("../dist/channels/bridge.js");
const { openChannel } = require("../dist/channels/channel-service.js");
const { withPostedMessage } = require("../dist/channels/message-budget.js");
const {
  CHANNEL_MAX_SOCKETS_PER_USER,
  CHANNEL_MESSAGE_MAX_BYTES,
} = require("../dist/constants/channels.js");
const { SIDECAR_UNAVAILABLE_BODY } = require("../dist/constants/sidecar.js");

/** @typedef {import("../dist/channels/sse-stream.js").SseStream} SseStream */

afterEach(closeEverything);

void test("refuses a user more sidecar sockets than the cap, not another user", async () => {
  const sidecar = await startSidecar();
  for (let i = 0; i < CHANNEL_MAX_SOCKETS_PER_USER; i += 1)
    await openOn(sidecar);
  const refused = await openChannel(
    fakeContext().ctx,
    actorOf(OWNER),
    STEADY_RIGHTS,
    sidecar.connect,
  );
  assert.ok(refused instanceof HTTPResult);
  assert.equal(refused.getStatus(), 429);
  assert.equal(sidecar.paths.length, CHANNEL_MAX_SOCKETS_PER_USER);
  await openOn(sidecar, INTRUDER);
});

void test("counts a stream still connecting against the cap", async () => {
  const sidecar = await startSidecar();
  for (let i = 0; i < CHANNEL_MAX_SOCKETS_PER_USER - 1; i += 1)
    await openOn(sidecar);
  /** @type {() => void} */
  let release = () => undefined;
  /** @type {Promise<void>} */
  const held = new Promise((resolve) => {
    release = resolve;
  });
  const slowConnect = async () => {
    await held;
    return sidecar.connect();
  };
  const pending = openChannel(
    fakeContext().ctx,
    actorOf(OWNER),
    STEADY_RIGHTS,
    slowConnect,
  );
  const refused = await openChannel(
    fakeContext().ctx,
    actorOf(OWNER),
    STEADY_RIGHTS,
    sidecar.connect,
  );
  assert.equal(refused.getStatus(), 429);
  release();
  assert.equal(await pending, undefined);
});

void test("answers 503 with the shared sidecar_unavailable body", async () => {
  const result = await openChannel(
    fakeContext().ctx,
    actorOf(OWNER),
    STEADY_RIGHTS,
    async () => {
      throw new Error("down");
    },
  );
  assert.equal(result.getStatus(), 503);
  assert.deepEqual(result.getBody(), JSON.stringify(SIDECAR_UNAVAILABLE_BODY));
});

const PIECE = Buffer.alloc(CHANNEL_MESSAGE_MAX_BYTES / 6);
const SIGN_IN_CHECK_MS = 30;

/** @param {number} [contentLength] */
function postedContext(contentLength) {
  const headers =
    contentLength === undefined
      ? {}
      : { "content-length": String(contentLength) };
  const rawRequest = Object.assign(new Readable({ read: () => undefined }), {
    headers,
  });
  return { rawRequest };
}

/**
 * Starts reading a message of `userId` that never ends, and waits until its
 * `pieces` sixths of the largest message have arrived.
 * @param {string} userId
 * @param {number} pieces
 */
async function holdPieces(userId, pieces) {
  const context = postedContext();
  const settled = withPostedMessage(context, userId, async () => "ended").catch(
    (/** @type {unknown} */ error) => error,
  );
  for (let i = 0; i < pieces; i += 1) {
    context.rawRequest.push(PIECE);
    await waitFor(
      () => context.rawRequest.readableLength === 0,
      "a piece to be read",
    );
  }
  return {
    settled,
    leave: async () => {
      context.rawRequest.destroy();
      await settled;
    },
  };
}

/**
 * The status a small message of `userId` gets, 204 once delivered.
 * @param {string} userId
 * @param {number} [contentLength]
 */
async function postSmall(userId, contentLength) {
  const context = postedContext(contentLength);
  context.rawRequest.push("{}");
  context.rawRequest.push(null);
  try {
    return await withPostedMessage(context, userId, async () => 204);
  } catch (error) {
    if (error instanceof HTTPResult) return error.getStatus();
    throw error;
  }
}

void test("holds a user to one message of the largest size, and everyone to the shared budget", async () => {
  const first = await holdPieces("user-a", 6);
  assert.equal(await postSmall("user-a"), 429);
  assert.equal(await postSmall("user-b"), 204);
  const second = await holdPieces("user-b", 6);
  assert.equal(await postSmall("user-c"), 429);
  await first.leave();
  assert.equal(await postSmall("user-c"), 204);
  assert.equal(await postSmall("user-a", CHANNEL_MESSAGE_MAX_BYTES), 204);
  await second.leave();
});

void test("counts what arrived of a message, not what it may become", async () => {
  const open = await Promise.all(
    Array.from({ length: 4 }, () => holdPieces("user-a", 1)),
  );
  assert.equal(await postSmall("user-a"), 204);
  const tooMuch = 3 * PIECE.length;
  assert.equal(await postSmall("user-a", tooMuch), 429);
  assert.equal(await postSmall("user-b", tooMuch), 204);
  await Promise.all(open.map((message) => message.leave()));
  assert.equal(await postSmall("user-a", tooMuch), 204);
});

void test("holds a message until it is delivered", async () => {
  const context = postedContext();
  for (let i = 0; i < 6; i += 1) context.rawRequest.push(PIECE);
  context.rawRequest.push(null);
  /** @type {() => void} */
  let deliver = () => undefined;
  let isDelivering = false;
  const posted = withPostedMessage(
    context,
    "user-a",
    (message) =>
      new Promise((resolve) => {
        isDelivering = true;
        deliver = () => resolve(message.length);
      }),
  );
  await waitFor(() => isDelivering, "the delivery");
  assert.equal(await postSmall("user-a"), 429);
  deliver();
  assert.equal(await posted, CHANNEL_MESSAGE_MAX_BYTES);
  assert.equal(await postSmall("user-a"), 204);
});

void test("refuses a message past the largest size, declared or not", async () => {
  assert.equal(await postSmall("user-a", CHANNEL_MESSAGE_MAX_BYTES + 1), 413);
  const { settled } = await holdPieces("user-a", 7);
  const refusal = await settled;
  assert.ok(refusal instanceof HTTPResult);
  assert.equal(refusal.getStatus(), 413);
  assert.equal(await postSmall("user-a"), 204);
});

void test("gives up on a message whose client left before it was read", async () => {
  const context = postedContext();
  context.rawRequest.destroy();
  await assert.rejects(
    withPostedMessage(context, "user-a", async () => "delivered"),
  );
});

/** The channel controller, for any user a `Bearer <user id>` header names. */
function loadChannelController() {
  /** @param {string | undefined} token */
  const authenticate = async (token) => {
    await delay(SIGN_IN_CHECK_MS);
    if (token === undefined) throw new HTTPResult(401);
    return { userId: token, tenantId: "default" };
  };
  /** @param {{ userId: string }} data */
  const userOf = async ({ userId }) => ({ _id: userId });
  void ImplementInterface(auth.internal, {
    AuthUserAuthenticator: authenticate,
    IfAuthUserAuthenticator: authenticate,
    AuthRawUserValidator: userOf,
    AuthUserValidator: userOf,
    IfAuthUserValidator: userOf,
    AuthOwnerOnlyValidator: userOf,
  });
  const restoreRequire = installRequireMocks(
    new Map([
      [
        "../assistant/permission",
        {
          authorizeAssistantUser: async () => ({
            tenantId: "default",
            ...ANALYST_RIGHTS,
          }),
        },
      ],
    ]),
  );
  try {
    return require("../dist/routes/channels.js").AIChannelController;
  } finally {
    restoreRequire();
  }
}

/**
 * Serves the message route as the API does: every parameter provider starts at
 * once, and the handler runs when all have answered.
 * @param {import("node:test").TestContext} t
 * @param {string} connectionId
 */
async function serveMessages(t, connectionId) {
  const AIChannelController = loadChannelController();
  const parameters = GetMetadata(
    AIChannelController,
    ControllerMeta,
  ).getParameterArray("messages");
  /** @type {boolean[]} Whether each request's body was read when it was answered. */
  const bodyReads = [];
  const server = http.createServer(async (rawRequest, rawResponse) => {
    const controller = new AIChannelController();
    const context = {
      rawRequest,
      rawResponse,
      routeParameters: { connectionId },
      url: new URL("http://backend.test/"),
      response: new HTTPResult(),
    };
    /** @type {HTTPResult} */
    let result;
    try {
      const values = await Promise.all(
        parameters.map((parameter) =>
          computeParameter(context, parameter, controller),
        ),
      );
      result = await controller.messages(...values);
    } catch (error) {
      result = error instanceof HTTPResult ? error : new HTTPResult(500);
    }
    bodyReads.push(rawRequest.readableDidRead);
    result.sendResponse(rawResponse);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const { port } = z.object({ port: z.number() }).parse(server.address());
  /**
   * Posts a message; without `body`, starts one and sends no more of it.
   * @param {{ userId?: string, headers?: Record<string, string>, body?: string }} message
   * @returns {Promise<number>}
   */
  const send = ({ userId, headers, body }) =>
    new Promise((resolve) => {
      const authorization =
        userId === undefined ? {} : { authorization: `Bearer ${userId}` };
      const request = http.request(
        {
          port,
          host: "127.0.0.1",
          method: "POST",
          headers: { ...authorization, ...headers },
        },
        (response) => {
          response.resume();
          resolve(response.statusCode ?? 0);
        },
      );
      request.on("error", () => resolve(0));
      if (body === undefined) request.write("{");
      else request.end(body);
    });
  return { bodyReads, send };
}

void test("answers an anonymous message without reading its body", async (t) => {
  const { bodyReads, send } = await serveMessages(t, "unknown");
  assert.equal(await send({}), 401);
  assert.deepEqual(bodyReads, [false]);
});

void test("delivers a user's message while messages of others stay open", async (t) => {
  const sidecar = await startSidecar();
  const { connectionId } = await openOn(sidecar);
  const { send } = await serveMessages(t, connectionId);
  const declared = { "content-length": String(CHANNEL_MESSAGE_MAX_BYTES) };
  for (const headers of [{}, {}, declared, declared]) {
    void send({ headers });
    void send({ userId: INTRUDER, headers });
  }
  assert.equal(await send({ userId: OWNER, body: '{"n":1}' }), 204);
  await delay(SIGN_IN_CHECK_MS * 2);
  assert.equal(await send({ userId: OWNER, body: '{"n":2}' }), 204);
  await waitFor(() => sidecar.received.length === 2, "the posted frames");
  assert.deepEqual(sidecar.received, ['{"n":1}', '{"n":2}']);
});

void test("pauses a sidecar socket once per full sink, however many frames arrive", async () => {
  const sidecar = await startSidecar();
  const socket = await sidecar.connect();
  /** @type {Array<() => void>} */
  const drains = [];
  /** @type {SseStream} */
  const stream = {
    send: (name) => name === "ready",
    onDrain: (listener) => drains.push(listener),
    onClose: () => undefined,
    close: () => undefined,
    isClosed: () => false,
  };
  openBridge({
    actor: actorOf(OWNER),
    rights: STEADY_RIGHTS,
    socket,
    stream,
    onOpened: () => undefined,
    onClosed: () => undefined,
  });
  for (const client of sidecar.sockets) {
    for (let i = 0; i < 5; i += 1) client.send(`{"n":${i}}`);
  }
  await delay(50);
  assert.equal(drains.length, 1);
  socket.terminate();
});
