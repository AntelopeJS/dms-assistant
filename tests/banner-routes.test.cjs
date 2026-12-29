const assert = require("node:assert/strict");
const { z } = require("zod");
const { test } = require("node:test");
const {
  PAGE_LOCALES: PAGE_LOCALE_FILES,
  isTranslated,
  readLocale,
} = require("./helpers/page-locales.cjs");
const {
  OWNER,
  answer,
  bodyOf,
  reset,
  sidecar,
  useRouteHarness,
} = require("./helpers/route-harness.cjs");

const ActionSchema = z.looseObject({
  target: z.looseObject({ url: z.unknown().optional() }).optional(),
});
const BannerBodySchema = z.looseObject({
  tone: z.unknown().optional(),
});
const ActionBannerSchema = BannerBodySchema.extend({
  actions: z.array(ActionSchema),
});
const harness = useRouteHarness();

const PAGE_LOCALES = PAGE_LOCALE_FILES.map(readLocale);
const I18N_KEY = /\$dms_assistant\.[A-Za-z0-9_.-]+/g;

/**
 * The `$dms_assistant` keys an answer holds that a page locale does not translate.
 * @param {unknown} answer
 */
function untranslated(answer) {
  const keys = JSON.stringify(answer).match(I18N_KEY) ?? [];
  return PAGE_LOCALES.flatMap((locale) =>
    keys.filter((key) => !isTranslated(locale, key)),
  );
}

const ONLINE_STATUS = {
  status: "ready",
  provider: "claude",
  builderAvailable: true,
  mode: "auto",
  generationMode: "safe",
  workingConversations: 0,
  pendingApprovals: 0,
  pendingQuestions: 0,
  port: 4123,
  checkpointsAvailable: true,
};

void test("raises the most pressing status banner: offline with Restart, a failed turn, then requests waiting", async () => {
  reset();
  const status = new harness.routes.AIStatusController();
  sidecar.isDown = true;
  const offline = bodyOf(ActionBannerSchema, await status.banner(OWNER));
  assert.equal(offline.tone, "error");
  assert.deepEqual(offline.actions[0].target, {
    type: "api",
    url: "/ai/sidecar/restart",
    method: "POST",
    successMessage: "$dms_assistant.status.banner.offline.restarted",
  });
  sidecar.isDown = false;
  answer("GET", "/status", 200, {
    ...ONLINE_STATUS,
    pendingQuestions: 1,
    lastError: "Agent exited",
  });
  const failed = bodyOf(z.json(), await status.banner(OWNER));
  answer("GET", "/status", 200, { ...ONLINE_STATUS, pendingQuestions: 1 });
  const waiting = bodyOf(BannerBodySchema, await status.banner(OWNER));
  assert.equal(waiting.tone, "warning");
  assert.deepEqual(untranslated([offline, failed, waiting]), []);
});

void test("draws no status banner while all is well", async () => {
  reset();
  answer("GET", "/status", 200, ONLINE_STATUS);
  const result = await new harness.routes.AIStatusController().banner(OWNER);
  assert.equal(result.getStatus(), 204);
});

void test("translates the ChatGPT banners and draws none while the sidecar is down", async () => {
  reset();
  const account = new harness.routes.AICodexAccountController();
  const loginUrl = "https://auth.openai.com/api/accounts/authorize?state=s";
  answer("GET", "/codex/account", 200, { isSignedIn: false, loginUrl });
  const signedOut = bodyOf(z.json(), await account.banner());
  answer("GET", "/codex/account", 200, {
    isSignedIn: true,
    email: "dev@example.com",
  });
  const signedIn = bodyOf(z.json(), await account.banner());
  assert.deepEqual(untranslated([signedOut, signedIn]), []);
  sidecar.isDown = true;
  assert.equal((await account.banner()).getStatus(), 204);
});

void test("hands a pasted return address to the sidecar, and its refusal back", async () => {
  reset();
  const account = new harness.routes.AICodexAccountController();
  const pasted = "http://127.0.0.1:4123/auth/chatgpt/callback?code=c&state=s";
  answer("POST", "/codex/callback", 400, {
    message: "Not the sign-in address",
  });
  const refused = await account.finishSignIn({ url: pasted });
  assert.equal(refused.getStatus(), 400);
  assert.deepEqual(bodyOf(z.json(), refused), {
    message: "Not the sign-in address",
  });
  assert.deepEqual(sidecar.requests.at(-1).body, { url: pasted });
});

const LockedProviderSchema = z.object({
  fields: z.array(
    z.object({
      component: z.object({
        options: z.object({ items: z.array(z.unknown()) }),
      }),
    }),
  ),
});

void test("words the Codex sign-in reason in the settings page's own text, in every page locale", async () => {
  reset();
  answer("GET", "/settings", 200, {
    providers: {
      codex: {
        available: false,
        reason: "Sign in with ChatGPT in Assistant › Settings.",
        code: "codex_not_signed_in",
        tier: "native",
      },
    },
  });
  const form = LockedProviderSchema.parse(
    await harness.routes.applySidecarSettings(new Set(), {
      fields: [
        {
          id: "provider",
          type: "select",
          component: { type: "x", options: { items: [{ value: "codex" }] } },
        },
      ],
    }),
  );
  assert.deepEqual(form.fields[0]?.component.options.items, [
    {
      value: "codex",
      disabled: true,
      description: "$dms_assistant.settings.provider.codex_not_signed_in",
    },
  ]);
  assert.deepEqual(untranslated(form), []);
});
