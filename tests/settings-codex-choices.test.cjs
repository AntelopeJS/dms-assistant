const assert = require("node:assert/strict");
const { test } = require("node:test");
const { z } = require("zod");
const {
  answer,
  reset,
  sidecar,
  useRouteHarness,
} = require("./helpers/route-harness.cjs");

const harness = useRouteHarness();

const ChoicesField = z.object({
  component: z.object({
    options: z.object({
      items: z.array(
        z.object({
          value: z.string(),
          label: z.string(),
          description: z.string(),
        }),
      ),
    }),
  }),
});

const CODEX_MODELS = [
  {
    id: "alpha",
    displayName: "Alpha",
    description: "The model Codex starts on",
    efforts: [
      { effort: "low", description: "Fast" },
      { effort: "medium", description: "Balanced" },
    ],
    defaultEffort: "low",
    isDefault: true,
  },
  {
    id: "beta",
    displayName: "Beta",
    description: "A model that thinks longer",
    efforts: [
      { effort: "high", description: "Thorough" },
      { effort: "xhigh", description: "Slowest" },
    ],
    defaultEffort: "high",
    isDefault: false,
  },
];

/**
 * @param {Record<string, unknown>} settings - What the sidecar answers to `GET /settings`.
 * @returns {Promise<{ value: string, label: string, description: string }[][]>} The choices of the Codex model field, then of the effort field.
 */
async function codexChoices(settings) {
  reset();
  answer("GET", "/settings", 200, settings);
  /** @param {string} id */
  const field = (id) => ({
    id,
    type: "select",
    component: { type: "x", options: { items: [] } },
  });
  const options = await harness.routes.applySidecarSettings(new Set(), {
    fields: [field("provider"), field("codexModel"), field("codexEffort")],
  });
  return options.fields
    .slice(1)
    .map((entry) => ChoicesField.parse(entry).component.options.items);
}

void test("offers the models of Codex's own catalog on the settings form, named and described as the catalog does (fails a form that lists a fixed set of models)", async () => {
  const [models] = await codexChoices({ codexModels: CODEX_MODELS });
  assert.deepEqual(models, [
    {
      value: "alpha",
      label: "Alpha",
      description: "The model Codex starts on",
    },
    { value: "beta", label: "Beta", description: "A model that thinks longer" },
  ]);
});

void test("offers the efforts of the model the settings hold, with the catalog's descriptions (fails a form that offers the efforts of the default model whatever is chosen)", async () => {
  const [, efforts] = await codexChoices({
    codexModel: "beta",
    codexModels: CODEX_MODELS,
  });
  assert.deepEqual(efforts, [
    { value: "high", label: "high", description: "Thorough" },
    { value: "xhigh", label: "xhigh", description: "Slowest" },
  ]);
});

void test("offers the efforts of the catalog's default model while no model is chosen, or one the catalog no longer lists (fails a form that offers no effort until a model is chosen)", async () => {
  const expected = [
    { value: "low", label: "low", description: "Fast" },
    { value: "medium", label: "medium", description: "Balanced" },
  ];
  for (const codexModel of [null, "retired"]) {
    const [, efforts] = await codexChoices({
      codexModel,
      codexModels: CODEX_MODELS,
    });
    assert.deepEqual(efforts, expected, String(codexModel));
  }
});

void test("offers no model and no effort when the sidecar sends no catalog, and still serves the form (fails a form that breaks on a sidecar without Codex)", async () => {
  for (const settings of [{}, { codexModels: [] }]) {
    const choices = await codexChoices(settings);
    assert.deepEqual(choices, [[], []], JSON.stringify(settings));
  }
});

void test("serves the Codex model and effort the settings hold, and forwards no catalog back to the sidecar", async () => {
  reset();
  answer("GET", "/settings", 200, {
    codexModel: "beta",
    codexEffort: "high",
    codexModels: CODEX_MODELS,
  });
  const settings = new harness.routes.AISettingsController();
  const served = await settings.getSettings();
  assert.deepEqual([served.codexModel, served.codexEffort], ["beta", "high"]);
  answer("PUT", "/settings", 200, {});
  await settings.updateSettings({
    codexModel: "alpha",
    codexEffort: null,
    codexModels: CODEX_MODELS,
  });
  assert.deepEqual(sidecar.requests.at(-1).body, {
    codexModel: "alpha",
    codexEffort: null,
  });
});
