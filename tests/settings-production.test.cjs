const assert = require("node:assert/strict");
const { afterEach, test } = require("node:test");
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
const { agentSection } = require("../dist/pages/settings/sections.js");

const harness = useRouteHarness();
const { config, dmsAi } = harness.routes;
const NO_CONTENT = 204;
const PRODUCTION = { production: true, subscription: "server" };

afterEach(() => {
  config.setConfig(config.resolveConfig(undefined));
  dmsAi.setDmsAiPort(undefined);
});

/** @param {string} id */
function field(id) {
  return {
    id,
    type: "string",
    defaultValue: "x",
    offersDefault: true,
    component: { type: "input", options: {} },
  };
}

const FormSchema = z.object({
  fields: z.array(
    z.looseObject({
      id: z.string(),
      readonly: z.unknown().optional(),
      offersDefault: z.unknown().optional(),
      fields: z
        .array(
          z.looseObject({ id: z.string(), readonly: z.unknown().optional() }),
        )
        .optional(),
    }),
  ),
});

void test("shows the settings the sidecar says the config sets read-only under the config pill, with no default to restore, and leaves the others editable (fails a form that lets a locked key be edited or locks them all)", async () => {
  reset();
  answer("GET", "/settings", 200, {
    lockedKeys: ["provider", "thinking", "notifyRequests"],
  });
  const form = FormSchema.parse(
    await harness.routes.applySidecarSettings(new Set(), {
      fields: [
        field("provider"),
        field("claudeModel"),
        field("thinking"),
        {
          id: "unanswered",
          fields: [field("requestTimeoutMinutes"), field("notifyRequests")],
        },
      ],
    }),
  );
  const badge = {
    badge: { label: "$dms_assistant.settings.locked.badge", tone: "neutral" },
  };
  const byId = new Map(form.fields.map((entry) => [entry.id, entry]));
  assert.deepEqual(byId.get("provider")?.readonly, badge);
  assert.equal(byId.get("provider")?.offersDefault, undefined);
  assert.deepEqual(byId.get("thinking")?.readonly, badge);
  assert.equal(byId.get("claudeModel")?.readonly, undefined);
  const [timeout, notify] = byId.get("unanswered")?.fields ?? [];
  assert.equal(timeout?.readonly, undefined);
  assert.deepEqual(notify?.readonly, badge);
  for (const file of PAGE_LOCALES) {
    assert.ok(isTranslated(readLocale(file), badge.badge.label), file);
  }
});

void test("locks nothing when the sidecar names no locked key (fails a form that locks in development)", async () => {
  reset();
  answer("GET", "/settings", 200, {});
  const form = FormSchema.parse(
    await harness.routes.applySidecarSettings(new Set(), {
      fields: [field("provider")],
    }),
  );
  assert.equal(form.fields[0]?.readonly, undefined);
});

void test("keeps the lock list out of the form's values and out of what a save sends the sidecar (fails a route that hands the form its own lock list)", async () => {
  reset();
  answer("GET", "/settings", 200, {
    thinking: "low",
    lockedKeys: ["thinking"],
  });
  const values = await new harness.routes.AISettingsController().getSettings();
  assert.ok(!(values instanceof HTTPResult));
  assert.equal(values.thinking, "low");
  assert.equal(Object.hasOwn(values, "lockedKeys"), false);
  answer("PUT", "/settings", 200, {});
  await new harness.routes.AISettingsController().updateSettings({
    lockedKeys: ["x"],
    notifyRequests: true,
  });
  assert.deepEqual(sidecar.requests.at(-1)?.body, { notifyRequests: true });
});

/** @param {"member" | "server" | "machine"} subscription */
function fieldIds(subscription) {
  return agentSection(subscription).fields.map((entry) => entry.id);
}

void test("leaves a member's subscription no agent to pick, and every other subscription the agent field (fails a page that shows the config's agent to members)", () => {
  assert.ok(!fieldIds("member").includes("provider"));
  assert.ok(fieldIds("member").includes("claudeModel"));
  assert.ok(fieldIds("server").includes("provider"));
  assert.ok(fieldIds("machine").includes("provider"));
});

/** @param {unknown} access */
function statusWith(access) {
  answer("GET", "/status", 200, { status: "idle", provider: "claude", access });
}

const BannerSchema = z.looseObject({
  tone: z.string(),
  title: z.unknown(),
  description: z.unknown(),
});

const KeySchema = z.union([
  z.string(),
  z.looseObject({ key: z.string() }).transform(({ key }) => key),
]);

/** @param {unknown} text */
function keyOf(text) {
  return KeySchema.parse(text);
}

/** @param {unknown} content */
function assertTranslated(content) {
  const banner = BannerSchema.parse(content);
  for (const file of PAGE_LOCALES) {
    for (const text of [banner.title, banner.description]) {
      assert.ok(
        isTranslated(readLocale(file), keyOf(text)),
        `${file} ${keyOf(text)}`,
      );
    }
  }
}

/** @param {HTTPResult} result */
function bannerOf(result) {
  return result.getStatus() === NO_CONTENT
    ? undefined
    : BannerSchema.parse(bodyOf(z.json(), result));
}

const connection = () => new harness.routes.AIConnectionController();

void test("says whether the server holds the configured agent's credential, in a server subscription of production only (fails a banner that shows in development, under members' subscriptions, or calls a missing credential fine)", async () => {
  reset();
  statusWith({ ...PRODUCTION, configured: true });
  const ok = bannerOf(await connection().banner({ _id: "u" }));
  assert.equal(ok?.tone, "success");
  assertTranslated(ok);
  statusWith({ ...PRODUCTION, configured: false });
  const missing = bannerOf(await connection().banner({ _id: "u" }));
  assert.equal(missing?.tone, "error");
  assertTranslated(missing);
  for (const access of [
    { production: false, subscription: "machine", configured: true },
    { production: true, subscription: "member", configured: true },
    undefined,
  ]) {
    statusWith(access);
    assert.equal(
      (await connection().banner({ _id: "u" })).getStatus(),
      NO_CONTENT,
      JSON.stringify(access),
    );
  }
});

const account = () => new harness.routes.AICodexAccountController();

void test("shows production's Codex account without sign-in or sign-out, and only when the config runs Codex (fails a production banner offering the machine's sign-in)", async () => {
  reset();
  sidecar.isDevelopment = false;
  answer("GET", "/codex/account", 200, {
    isSignedIn: true,
    email: "a@b.test",
    loginUrl: "https://login",
  });
  assert.equal((await account().banner()).getStatus(), NO_CONTENT);
  config.setConfig(config.resolveConfig({ provider: "codex" }));
  const signedIn = z
    .looseObject({ actions: z.array(z.unknown()) })
    .parse(bodyOf(z.json(), await account().banner()));
  assert.deepEqual(signedIn.actions, []);
  answer("GET", "/codex/account", 200, {
    isSignedIn: false,
    loginUrl: "https://login",
  });
  const signedOut = bannerOf(await account().banner());
  assert.equal(signedOut?.tone, "warning");
  assert.equal(Object.hasOwn(signedOut ?? {}, "actions"), false);
  assertTranslated(signedOut);
});

void test("refuses the ChatGPT sign-in and sign-out in production, nothing reaching the sidecar (fails a route that lets production sign the server's account in or out)", async () => {
  reset();
  sidecar.isDevelopment = false;
  answer("POST", "/codex/logout", 200, {});
  answer("POST", "/codex/callback", 200, {});
  for (const result of [
    await account().logout(),
    await account().finishSignIn({ url: "http://127.0.0.1/cb" }),
  ]) {
    assert.ok(result instanceof HTTPResult);
    assert.equal(result.getStatus(), 403);
    for (const file of PAGE_LOCALES) {
      const { message } = z
        .object({ message: z.string() })
        .parse(bodyOf(z.json(), result));
      assert.ok(isTranslated(readLocale(file), message), file);
    }
  }
  assert.deepEqual(sidecar.requests, []);
});

const AgentFormSchema = z.object({
  fields: z.array(
    z.object({
      component: z.object({
        options: z.object({ items: z.array(z.object({ value: z.string() })) }),
      }),
    }),
  ),
  schema: z.object({
    properties: z.object({ provider: z.object({ enum: z.array(z.string()) }) }),
  }),
});

const AGENT_STATUSES = {
  claude: { available: true, tier: "native" },
  codex: { available: true, tier: "native" },
  gemini: { available: false, tier: "acp", label: "Gemini CLI" },
};

/** @param {{ development: boolean }} environment */
async function agentValuesFor(environment) {
  reset();
  harness.routes.environment.setPagesEnvironment({
    development: environment.development,
    subscription: environment.development ? "machine" : "server",
  });
  answer("GET", "/settings", 200, { providers: AGENT_STATUSES });
  const form = await harness.routes.applySidecarSettings(new Set(), {
    fields: [
      {
        id: "provider",
        type: "string",
        component: {
          type: "select",
          options: { items: [{ value: "claude" }, { value: "codex" }] },
        },
      },
    ],
    schema: {
      properties: { provider: { type: "string", enum: ["claude", "codex"] } },
    },
  });
  const { fields, schema } = AgentFormSchema.parse(form);
  return {
    items: fields[0].component.options.items.map((item) => item.value),
    schema: schema.properties.provider.enum,
  };
}

void test("lists no second-tier agent in production, not even disabled, and every one in development (fails a production page that offers or accepts an ACP agent)", async () => {
  const production = await agentValuesFor({ development: false });
  assert.deepEqual(production.items, ["claude", "codex"]);
  assert.deepEqual(production.schema, ["claude", "codex"]);
  const development = await agentValuesFor({ development: true });
  assert.deepEqual(development.items, ["claude", "codex", "gemini"]);
  assert.deepEqual(development.schema, ["claude", "codex", "gemini"]);
});
