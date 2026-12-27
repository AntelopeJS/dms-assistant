const assert = require("node:assert/strict");
const http = require("node:http");
const { after, afterEach, before, test } = require("node:test");
const { z } = require("zod");
const {
  closeEverything,
  delay,
  openOn,
  startSidecar,
  waitFor,
} = require("./helpers/channels.cjs");
const { installRequireMocks } = require("./helpers/require-mocks.cjs");

const SEVERAL_POLLS_MS = 350;
const CLIENT_TOKEN = "client-token";

let isBusy = false;
let isRunning = true;
let revivals = 0;
let port = 0;
/** @type {() => Promise<void>} */
let drainBridges;

const api = http.createServer((req, res) => {
  const isAsked =
    req.url === "/busy" &&
    req.headers.authorization === `Bearer ${CLIENT_TOKEN}`;
  res.statusCode = isAsked ? 200 : 404;
  res.end(JSON.stringify({ isBusy }));
});

before(async () => {
  await new Promise((resolve) => api.listen(0, "127.0.0.1", () => resolve()));
  port = z.object({ port: z.number() }).parse(api.address()).port;
  const restoreRequire = installRequireMocks(
    new Map([
      [
        "../lifecycle/spawn-sidecar",
        {
          ensureSidecarRunning: async () => {
            if (!isRunning) revivals += 1;
          },
          getSidecarClientToken: () => CLIENT_TOKEN,
          getSidecarPort: () => (isRunning ? port : null),
          isSidecarRunning: () => isRunning,
        },
      ],
    ]),
  );
  try {
    ({ drainBridges } = require("../dist/channels/drain.js"));
  } finally {
    restoreRequire();
  }
});

afterEach(async () => {
  isBusy = false;
  isRunning = true;
  await closeEverything();
});

after(() => api.close());

void test("ends every stream when no turn runs", async () => {
  const sidecar = await startSidecar();
  const first = await openOn(sidecar);
  const second = await openOn(sidecar);
  await drainBridges();
  await waitFor(() => sidecar.closed === 2, "sidecar sockets close");
  assert.deepEqual([first.output.ended, second.output.ended], [true, true]);
});

void test("a running turn keeps its stream until it ends (fails a drain that lets the core stop the sidecar under the turn)", async () => {
  isBusy = true;
  const sidecar = await startSidecar();
  const { output } = await openOn(sidecar);
  let isDrained = false;
  const draining = drainBridges().then(() => {
    isDrained = true;
  });
  await delay(SEVERAL_POLLS_MS);
  sidecar.sockets[0].send('{"type":"text"}');
  await waitFor(() => output.text.includes('{"type":"text"}'), "a late frame");
  assert.deepEqual([isDrained, output.ended], [false, false]);
  isBusy = false;
  await draining;
  await waitFor(() => output.ended, "stream ends");
});

void test("ends every stream without starting a sidecar that had stopped", async () => {
  const sidecar = await startSidecar();
  const { output } = await openOn(sidecar);
  isRunning = false;
  await drainBridges();
  await waitFor(() => output.ended, "stream ends");
  assert.equal(revivals, 0);
});
