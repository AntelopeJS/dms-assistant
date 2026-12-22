const assert = require("node:assert/strict");
const { test } = require("node:test");
const custom = require("@antelopejs/interface-dms/base/custom");

const LEVELS = ["atom", "molecule", "organism"];
const DESIGN_ATOMS = [
  "button",
  "input",
  "badge",
  "status",
  "tabs",
  "segmented",
  "card",
  "table",
];
const EXPECTED = [
  "DmsAssistantActivityDetail",
  "DmsAssistantChangesView",
  "DmsAssistantConnectAssistant",
  "DmsAssistantGuardRails",
  "DmsAssistantPromptLauncher",
];

/** @type {{ name: string, meta: { level?: unknown, madeOf?: unknown } }[]} */
const declared = [];
const customComponent = custom.CustomComponent;
Object.defineProperty(custom, "CustomComponent", {
  configurable: true,
  value: (/** @type {string} */ name, /** @type {unknown[]} */ ...rest) => {
    const builder = customComponent(name, ...rest);
    const meta = builder.meta.bind(builder);
    builder.meta = (
      /** @type {{ level?: unknown, madeOf?: unknown }} */ value,
    ) => {
      declared.push({ name, meta: value });
      return meta(value);
    };
    return builder;
  },
});
require("../dist/pages/environment.js").setPagesEnvironment({
  development: true,
  subscription: "member",
});
require("../dist/pages/index.js");

void test("every custom component of the pages declares a level and a made-of list the interface accepts", () => {
  assert.deepEqual(declared.map(({ name }) => name).sort(), EXPECTED);
  for (const { name, meta } of declared) {
    assert.ok(LEVELS.includes(String(meta.level)), `${name} level`);
    assert.ok(Array.isArray(meta.madeOf), `${name} madeOf`);
    for (const part of meta.madeOf) {
      assert.ok(
        DESIGN_ATOMS.includes(String(part)),
        `${name} is made of ${part}`,
      );
    }
  }
});
