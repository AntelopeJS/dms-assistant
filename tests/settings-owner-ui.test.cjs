const assert = require("node:assert/strict");
const { test } = require("node:test");
const { z } = require("zod");
const { HTTPResult } = require("@antelopejs/interface-api");
const {
  answer,
  bodyOf,
  reset,
  sidecar,
  useRouteHarness,
} = require("./helpers/route-harness.cjs");
const {
  PAGE_LOCALES,
  isTranslated,
  readLocale,
} = require("./helpers/page-locales.cjs");

const harness = useRouteHarness();
const {
  DefaultDataTypes,
} = require("@antelopejs/interface-dms/base/data-types");
const { SETTINGS_SECTIONS } = require("../dist/pages/settings/sections.js");
const MARKER = "1";

/** Every form a request can write a guard rail in: the form's own fields, then the sidecar's stored keys. */
const GUARD_RAIL_WRITES = [
  [{ defaultModeClaude: "auto" }, { defaultModes: { claude: "auto" } }],
  [{ defaultModeCodex: "plan" }, { defaultModes: { codex: "plan" } }],
  [{ defaultModeAcp: "acceptEdits" }, { defaultModes: { acp: "acceptEdits" } }],
  [{ safeMode: false }, { generationMode: "vibe" }],
  [{ generationMode: "vibe" }, { generationMode: "vibe" }],
  [{ defaultModes: { claude: "auto" } }, { defaultModes: { claude: "auto" } }],
  [{ alwaysAskDependencies: false }, { alwaysAskDependencies: false }],
  [{ alwaysAskBlockRemoval: false }, { alwaysAskBlockRemoval: false }],
  [{ allowLocalSkills: true }, { allowLocalSkills: true }],
];

/**
 * @param {Record<string, import("../src/sidecar/json-body").JsonBody>} body
 * @param {string} [marker]
 */
function putSettings(body, marker) {
  return new harness.routes.AISettingsController().updateSettings(body, marker);
}

void test("refuses each form of a guard-rail write without the assistant UI's header, nothing reaching the sidecar", async () => {
  for (const [body] of GUARD_RAIL_WRITES) {
    for (const marker of [undefined, "", "true", "0"]) {
      reset();
      answer("PUT", "/settings", 200, {});
      const result = await putSettings(body, marker);
      const label = JSON.stringify([body, marker]);
      assert.ok(result instanceof HTTPResult, label);
      assert.equal(result.getStatus(), 403, label);
      assert.equal(bodyOf(z.json(), result).code, "forbidden", label);
      assert.deepEqual(sidecar.requests, [], label);
    }
  }
});

void test("refuses a guard-rail write with a key both locales translate, naming the header to send", async () => {
  reset();
  const result = await putSettings({ safeMode: false }, undefined);
  assert.ok(result instanceof HTTPResult);
  const body = bodyOf(
    z.object({ message: z.string(), params: z.object({ header: z.string() }) }),
    result,
  );
  assert.equal(body.params.header, "x-dms-ui-assistant");
  for (const file of PAGE_LOCALES) {
    assert.ok(isTranslated(readLocale(file), body.message), file);
  }
});

void test("forwards each form of a guard-rail write that carries the assistant UI's header", async () => {
  for (const [body, forwarded] of GUARD_RAIL_WRITES) {
    reset();
    answer("PUT", "/settings", 200, {});
    const result = await putSettings(body, MARKER);
    const label = JSON.stringify(body);
    assert.ok(!(result instanceof HTTPResult), label);
    assert.deepEqual(
      sidecar.requests.map((request) => [request.method, request.body]),
      [["PUT", forwarded]],
      label,
    );
  }
});

void test("refuses a free key and a guard rail sent together as a whole", async () => {
  reset();
  answer("PUT", "/settings", 200, {});
  const result = await putSettings({ thinking: "low", allowLocalSkills: true });
  assert.ok(result instanceof HTTPResult);
  assert.equal(result.getStatus(), 403);
  assert.deepEqual(sidecar.requests, []);
});

void test("refuses a key the module does not name as free", async () => {
  reset();
  answer("PUT", "/settings", 200, {});
  const result = await putSettings({ approvalPolicy: "never" });
  assert.ok(result instanceof HTTPResult);
  assert.equal(result.getStatus(), 403);
  assert.deepEqual(sidecar.requests, []);
});

const ChoicesSchema = z.object({
  items: z.array(z.object({ value: z.string() })),
});

/** Where the model and effort choices come from: the sidecar's catalog, per request. */
const CATALOG_CHOICE = "from-the-catalog";

/**
 * A value the form's field saves: its first choice, text or a switched-on switch.
 * @param {import("@antelopejs/interface-dms/base/form-types").FormField} field
 * @returns {string | boolean}
 */
function savedValue(field) {
  if (field.type instanceof DefaultDataTypes.SelectType) {
    const [first] = ChoicesSchema.parse(field.type.options).items;
    return first === undefined ? CATALOG_CHOICE : first.value;
  }
  if (field.type instanceof DefaultDataTypes.BooleanType) return true;
  return "claude-opus-5-5";
}

void test("saves every field the settings form has without the assistant UI's header", async () => {
  const fields = SETTINGS_SECTIONS.flatMap((section) => section.fields)
    .flatMap((entry) => ("fields" in entry ? entry.fields : [entry]))
    .filter((field) => !field.readonly);
  assert.deepEqual(
    fields.map((field) => field.id),
    [
      "provider",
      "claudeModel",
      "codexModel",
      "codexEffort",
      "thinking",
      "requestTimeoutMinutes",
      "notifyRequests",
      "checkpointRetentionDays",
    ],
  );
  for (const field of fields) {
    reset();
    answer("PUT", "/settings", 200, {});
    const result = await putSettings({ [field.id]: savedValue(field) });
    assert.ok(!(result instanceof HTTPResult), field.id);
    assert.deepEqual(
      sidecar.requests.map((request) => Object.keys(request.body ?? {})),
      [[field.id]],
      field.id,
    );
  }
});

void test("shows the Codex model and effort only while the agent is Codex, and leaves the Claude model always shown (fails a form that shows the Codex choices to a Claude Code setup)", () => {
  const fields = SETTINGS_SECTIONS.flatMap((section) => section.fields);
  const visibleWhen = Object.fromEntries(
    fields.map((field) => [field.id, field.visibleWhen]),
  );
  assert.deepEqual(visibleWhen.codexModel, {
    field: "provider",
    in: ["codex"],
  });
  assert.deepEqual(visibleWhen.codexEffort, {
    field: "provider",
    in: ["codex"],
  });
  assert.equal(visibleWhen.claudeModel, undefined);
});

void test("orders the Codex model and effort after the Claude model, before Thinking", () => {
  const ids = SETTINGS_SECTIONS.flatMap((section) => section.fields).map(
    (field) => field.id,
  );
  assert.deepEqual(
    ids.slice(ids.indexOf("claudeModel"), ids.indexOf("thinking") + 1),
    ["claudeModel", "codexModel", "codexEffort", "thinking"],
  );
});
