const assert = require("node:assert/strict");
const { test } = require("node:test");
const { HTTPResult } = require("@antelopejs/interface-api");
const { Logging } = require("@antelopejs/interface-core/logging");
const { queryLogs, startLogCapture } = require("../dist/logging/log-buffer.js");

void test("answers a log whose argument is a BigInt, as text (fails a buffer that keeps what JSON cannot write)", () => {
  startLogCapture();
  Logging.Error("reload failed for row", 42n);
  const result = new HTTPResult(200, queryLogs({ limit: 1 }));
  assert.match(String(result.getBody()), /"reload failed for row","42"/);
});
