const assert = require("node:assert/strict");
const { test } = require("node:test");
const { z } = require("zod");
const {
  answer,
  reset,
  sidecar,
  useRouteHarness,
} = require("./helpers/route-harness.cjs");
const {
  PAGE_LOCALES,
  isTranslated,
  readLocale,
} = require("./helpers/page-locales.cjs");
const {
  ACP_AGENT_DESCRIPTION,
  PROVIDER_OPTIONS,
} = require("../dist/pages/settings/options.js");
const { agentEntry } = require("../dist/vocabulary/index.js");

const harness = useRouteHarness();
const MARKER = "1";

const ItemSchema = z.object({
  value: z.string(),
  label: z.string(),
  description: z.string(),
  icon: z.string().optional(),
  disabled: z.boolean().optional(),
});

/** What the sidecar lists: Claude, Codex, then made-up ACP agents (the module names none). */
const PROVIDERS = {
  claude: { available: true, label: "Anthropic (Claude)", tier: "native" },
  codex: { available: true, label: "OpenAI (Codex)", tier: "native" },
  zeta: {
    available: true,
    label: "Zeta Agent",
    tier: "acp",
    signInCommand: "zeta login",
    npmPackage: "@acme/zeta-cli",
  },
  omega: {
    available: false,
    reason:
      "Run `omega auth` in a terminal to sign in to Omega, then check again.",
    code: "acp_not_signed_in",
    label: "Omega",
    tier: "acp",
    signInCommand: "omega auth",
    npmPackage: "@acme/omega-cli",
  },
  sigma: {
    available: false,
    reason: "Install @acme/sigma-cli to enable Sigma.",
    code: "acp_cli_missing",
    label: "Sigma",
    tier: "acp",
    signInCommand: "sigma login",
    npmPackage: "@acme/sigma-cli",
  },
};

/**
 * @param {Record<string, unknown>} settings - What the sidecar answers to `GET /settings`.
 * @returns {Promise<z.infer<typeof ItemSchema>[]>} The choices of the coding agent field.
 */
async function agentChoices(settings) {
  reset();
  answer("GET", "/settings", 200, settings);
  const options = await harness.routes.applySidecarSettings(new Set(), {
    fields: [
      {
        id: "provider",
        type: "select",
        component: { type: "x", options: { items: PROVIDER_OPTIONS } },
      },
    ],
  });
  const field = z
    .object({
      component: z.object({
        options: z.object({ items: z.array(ItemSchema) }),
      }),
    })
    .parse(options.fields[0]);
  return field.component.options.items;
}

void test("offers the native agents as declared, then each ACP agent the sidecar lists with its own label as text (fails a select that lists a fixed set of agents)", async () => {
  const items = await agentChoices({ providers: PROVIDERS });
  assert.deepEqual(
    items.map(({ value }) => value),
    ["claude", "codex", "zeta", "omega", "sigma"],
  );
  const [claude, codex, zeta] = items;
  assert.deepEqual(
    [claude.label, codex.label],
    PROVIDER_OPTIONS.map(({ label }) => label),
  );
  assert.equal(zeta.label, "Zeta Agent");
});

void test("lets the form save each ACP agent it offers: the schema the form checks a value against lists them after the native agents (fails a filter that adds the choices but leaves the declared enum, so picking an agent reads 'This value isn't valid')", async () => {
  reset();
  answer("GET", "/settings", 200, { providers: PROVIDERS });
  const options = await harness.routes.applySidecarSettings(new Set(), {
    fields: [],
    schema: {
      type: "object",
      properties: {
        provider: { type: "string", enum: ["claude", "codex"] },
        thinking: { type: "string", enum: ["off", "low"] },
      },
    },
  });
  const schema = z
    .object({
      properties: z.object({
        provider: z.object({ type: z.string(), enum: z.array(z.string()) }),
        thinking: z.object({ enum: z.array(z.string()) }),
      }),
    })
    .parse(options.schema);
  assert.deepEqual(schema.properties.provider, {
    type: "string",
    enum: ["claude", "codex", "zeta", "omega", "sigma"],
  });
  assert.deepEqual(schema.properties.thinking.enum, ["off", "low"]);
});

void test("gives every ACP agent one shared translated description and the fallback icon, never disabled while it can run", async () => {
  const items = await agentChoices({ providers: PROVIDERS });
  const zeta = items.find(({ value }) => value === "zeta");
  assert.equal(zeta?.description, ACP_AGENT_DESCRIPTION);
  assert.equal(zeta?.icon, agentEntry("zeta").icon);
  assert.equal(zeta?.disabled, undefined);
  for (const file of PAGE_LOCALES) {
    assert.ok(isTranslated(readLocale(file), ACP_AGENT_DESCRIPTION), file);
  }
});

void test("turns off an agent that cannot run, saying why from its code and its parameter (fails an item that stays pickable or shows no reason)", async () => {
  const items = await agentChoices({ providers: PROVIDERS });
  const byValue = Object.fromEntries(items.map((item) => [item.value, item]));
  assert.equal(byValue.omega.disabled, true);
  assert.equal(
    byValue.omega.description,
    "Run `omega auth` in a terminal to sign in to Omega, then check again.",
  );
  assert.equal(byValue.sigma.disabled, true);
  assert.equal(
    byValue.sigma.description,
    "Install @acme/sigma-cli to enable Sigma.",
  );
});

void test("words an unavailable agent from its code even when the sidecar sent no reason", async () => {
  const items = await agentChoices({
    providers: {
      ...PROVIDERS,
      omega: { ...PROVIDERS.omega, reason: undefined },
    },
  });
  assert.equal(
    items.find(({ value }) => value === "omega")?.description,
    "Run `omega auth` in a terminal to sign in to Omega, then check again.",
  );
});

void test("shows the sidecar's English reason for a code it does not know, and a translated fallback with none", async () => {
  const items = await agentChoices({
    providers: {
      ...PROVIDERS,
      omega: {
        available: false,
        reason: "Out of quota.",
        code: "from_the_future",
        label: "Omega",
        tier: "acp",
      },
      sigma: { available: false, label: "Sigma", tier: "acp" },
    },
  });
  const byValue = Object.fromEntries(items.map((item) => [item.value, item]));
  assert.equal(byValue.omega.description, "Out of quota.");
  assert.equal(byValue.sigma.disabled, true);
  for (const file of PAGE_LOCALES) {
    assert.ok(isTranslated(readLocale(file), byValue.sigma.description), file);
  }
});

void test("keeps Codex turned off with its translated reason, as before", async () => {
  const items = await agentChoices({
    providers: {
      claude: { available: true },
      codex: {
        available: false,
        reason: "Sign in.",
        code: "codex_not_signed_in",
      },
    },
  });
  const codex = items.find(({ value }) => value === "codex");
  assert.equal(codex?.disabled, true);
  for (const file of PAGE_LOCALES) {
    assert.ok(isTranslated(readLocale(file), codex?.description ?? ""), file);
  }
  assert.deepEqual(
    items.map(({ value }) => value),
    ["claude", "codex"],
  );
});

void test("offers only the native agents for an older sidecar that lists none, and for an answer without statuses", async () => {
  for (const settings of [{}, { providers: { claude: { available: true } } }]) {
    const items = await agentChoices(settings);
    assert.deepEqual(
      items.map(({ value }) => value),
      ["claude", "codex"],
      JSON.stringify(settings),
    );
  }
});

void test("draws an agent the module does not name with the fallback icon and tone", () => {
  assert.deepEqual(agentEntry("zeta"), { icon: "i-ph-robot", tone: "neutral" });
  assert.deepEqual(agentEntry("constructor"), agentEntry("zeta"));
  assert.equal(agentEntry("claude").icon, "i-ph-robot");
});

void test("serves the default mode of the ACP agents as defaultModeAcp and nests a save back into defaultModes.acp", async () => {
  reset();
  answer("GET", "/settings", 200, {
    defaultModes: { claude: "auto", codex: "normal", acp: "acceptEdits" },
    providers: PROVIDERS,
  });
  const settings = new harness.routes.AISettingsController();
  const served = await settings.getSettings();
  assert.deepEqual(
    [served.defaultModeClaude, served.defaultModeCodex, served.defaultModeAcp],
    ["auto", "normal", "acceptEdits"],
  );
  assert.equal(served.defaultModes, undefined);
  answer("PUT", "/settings", 200, {});
  await settings.updateSettings(
    { defaultModeAcp: "normal", providers: PROVIDERS },
    MARKER,
  );
  assert.deepEqual(sidecar.requests.at(-1).body, {
    defaultModes: { acp: "normal" },
  });
});

void test("reads an older sidecar's two default modes without an ACP one", async () => {
  reset();
  answer("GET", "/settings", 200, {
    defaultModes: { claude: "auto", codex: "normal" },
  });
  const served = await new harness.routes.AISettingsController().getSettings();
  assert.equal(served.defaultModeAcp, undefined);
  assert.equal(served.defaultModeCodex, "normal");
});
