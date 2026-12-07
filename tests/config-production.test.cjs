const assert = require("node:assert/strict");
const { test } = require("node:test");
const { resolveConfig } = require("../dist/config.js");

const DEFAULTS = {
  provider: "claude",
  model: "claude-opus-5-5",
  thinking: "medium",
  unansweredRequests: { denyAfterMinutes: 5, notify: true },
};

void test("gives every production key its default when the config names none (fails a config that leaves a key undefined)", () => {
  assert.deepEqual(resolveConfig(undefined), DEFAULTS);
  assert.deepEqual(resolveConfig({}), DEFAULTS);
});

void test("keeps the production values the config names", () => {
  assert.deepEqual(
    resolveConfig({
      backendUrl: "http://127.0.0.1:1",
      provider: "gemini",
      model: "gemini-3",
      thinking: "off",
      unansweredRequests: { denyAfterMinutes: 30, notify: false },
    }),
    {
      backendUrl: "http://127.0.0.1:1",
      provider: "gemini",
      model: "gemini-3",
      thinking: "off",
      unansweredRequests: { denyAfterMinutes: 30, notify: false },
    },
  );
});

void test("leaves a key on its default when its value is wrong, and the others as they are (fails a config that rejects the whole object or keeps the wrong value)", () => {
  assert.deepEqual(
    resolveConfig({
      provider: "  ",
      model: 4,
      thinking: "extreme",
      unansweredRequests: { denyAfterMinutes: 10, notify: "yes" },
    }),
    DEFAULTS,
  );
  assert.deepEqual(
    resolveConfig({
      provider: "opencode",
      unansweredRequests: { denyAfterMinutes: 15, notify: 1 },
    }),
    {
      ...DEFAULTS,
      provider: "opencode",
      unansweredRequests: { denyAfterMinutes: 15, notify: true },
    },
  );
  assert.deepEqual(resolveConfig({ unansweredRequests: "often" }), DEFAULTS);
  assert.deepEqual(resolveConfig("config"), DEFAULTS);
});
