const assert = require("node:assert/strict");
const { test } = require("node:test");
const { z } = require("zod");
const {
  answer,
  bodyOf,
  reset,
  sidecar,
  useRouteHarness,
} = require("./helpers/route-harness.cjs");

const harness = useRouteHarness();

const JsonSchema = z.json();
const StateSchema = z.object({
  providers: z.record(z.string(), z.json()),
  logins: z.record(z.string(), z.json()),
});
const NO_STORE = "no-store";
/** The header value the assistant's own UI sends. */
const UI = "1";

const STATE = {
  bootId: "boot-1",
  provider: "claude",
  logins: {
    claude: { status: "signed-in", source: "saved", email: "dev@acme.test" },
    codex: { status: "signed-out" },
  },
  codexLoginUrl: "https://auth.openai.com/api/accounts/authorize?state=s",
};

void test("relays the onboarding state uncached", async () => {
  reset();
  answer("GET", "/onboarding", 200, STATE);
  const result = await new harness.routes.AIOnboardingController().state();
  assert.deepEqual(bodyOf(JsonSchema, result), STATE);
  assert.equal(result.getHeaders()["Cache-Control"], NO_STORE);
});

void test("answers 502 when the sidecar's state is not the shape the popup reads", async () => {
  reset();
  for (const provider of ["", 7]) {
    answer("GET", "/onboarding", 200, { ...STATE, provider });
    const result = await new harness.routes.AIOnboardingController().state();
    assert.equal(result.getStatus(), 502, JSON.stringify(provider));
  }
});

void test("answers 503 while the sidecar is down", async () => {
  reset();
  sidecar.isDown = true;
  const result = await new harness.routes.AIOnboardingController().state();
  assert.equal(result.getStatus(), 503);
  assert.equal(result.getHeaders()["Cache-Control"], NO_STORE);
});

void test("answers 503 to the server's render while the sidecar sleeps, without asking it (fails when the page waits for a sidecar that is starting)", async () => {
  reset();
  answer("GET", "/onboarding", 200, STATE);
  const controller = new harness.routes.AIOnboardingController();
  const awake = await controller.state("false");
  assert.deepEqual(bodyOf(JsonSchema, awake), STATE);
  sidecar.isDown = true;
  const asked = sidecar.requests.length;
  const starts = sidecar.starts;
  const asleep = await controller.state("false");
  assert.equal(asleep.getStatus(), 503);
  assert.equal(asleep.getHeaders()["Cache-Control"], NO_STORE);
  assert.deepEqual([sidecar.requests.length, sidecar.starts], [asked, starts]);
  await controller.state();
  assert.equal(sidecar.starts, starts + 1);
});

void test("relays a pasted token as the only field and answers the check uncached", async () => {
  reset();
  answer("POST", "/onboarding/claude-token", 200, {
    ok: false,
    reason: "rejected",
  });
  const result = await new harness.routes.AIOnboardingController().claudeToken(
    { token: "sk-ant-oat01-test-only", unexpected: "dropped" },
    UI,
  );
  assert.deepEqual(bodyOf(JsonSchema, result), {
    ok: false,
    reason: "rejected",
  });
  assert.equal(result.getHeaders()["Cache-Control"], NO_STORE);
  assert.deepEqual(
    sidecar.requests.map(({ method, path, body }) => ({ method, path, body })),
    [
      {
        method: "POST",
        path: "/onboarding/claude-token",
        body: { token: "sk-ant-oat01-test-only" },
      },
    ],
  );
});

void test("relays a working token the sidecar could not save as unsaved", async () => {
  reset();
  answer("POST", "/onboarding/claude-token", 200, {
    ok: false,
    reason: "unsaved",
  });
  const result = await new harness.routes.AIOnboardingController().claudeToken(
    { token: "sk-ant-oat01-test-only" },
    UI,
  );
  assert.equal(result.getStatus(), 200);
  assert.deepEqual(bodyOf(JsonSchema, result), {
    ok: false,
    reason: "unsaved",
  });
});

void test("refuses a token body without a token before it reaches the sidecar", async () => {
  reset();
  const controller = new harness.routes.AIOnboardingController();
  for (const body of [undefined, {}, { token: 7 }]) {
    const result = await controller.claudeToken(body, UI);
    assert.equal(result.getStatus(), 400);
  }
  assert.deepEqual(sidecar.requests, []);
});

void test("relays the provider choice, naming no agent itself, and refuses a body with no provider name before the sidecar", async () => {
  reset();
  answer("POST", "/onboarding/provider", 200, { ...STATE, provider: "codex" });
  const controller = new harness.routes.AIOnboardingController();
  const chosen = await controller.provider({ provider: "codex" });
  assert.deepEqual(bodyOf(JsonSchema, chosen), { ...STATE, provider: "codex" });
  assert.equal(chosen.getHeaders()["Cache-Control"], NO_STORE);
  for (const body of [undefined, {}, { provider: "" }, { provider: 7 }]) {
    const refused = await controller.provider(body);
    assert.equal(refused.getStatus(), 400, JSON.stringify(body));
  }
  assert.equal(sidecar.requests.length, 1);
});

void test("relays an agent the sidecar lists as the provider, and words the sidecar's refusal of one it does not with the route's translation key (fails a relay that passes the sidecar's English through)", async () => {
  reset();
  answer("POST", "/onboarding/provider", 200, { ...STATE, provider: "zeta" });
  const controller = new harness.routes.AIOnboardingController();
  const chosen = await controller.provider({ provider: "zeta" });
  assert.equal(chosen.getStatus(), 200);
  assert.deepEqual(sidecar.requests.at(-1).body, { provider: "zeta" });
  answer("POST", "/onboarding/provider", 400, { message: "Unknown provider." });
  answer("POST", "/onboarding/acp-check", 400, {
    message: "Unknown provider.",
  });
  const refusals = [
    await controller.provider({ provider: "nobody" }),
    await controller.acpCheck({ provider: "nobody" }),
  ];
  for (const refused of refusals) {
    assert.equal(refused.getStatus(), 400);
    assert.deepEqual(bodyOf(JsonSchema, refused), {
      message: "$dms_assistant.errors.unknown_provider",
    });
    assert.equal(refused.getHeaders()["Cache-Control"], NO_STORE);
  }
});

void test("refuses a token posted without the assistant UI's header before it reaches the sidecar", async () => {
  reset();
  const controller = new harness.routes.AIOnboardingController();
  for (const marker of [undefined, "", "true"]) {
    const result = await controller.claudeToken(
      { token: "sk-ant-oat01-test-only" },
      marker,
    );
    assert.equal(result.getStatus(), 403);
  }
  assert.deepEqual(sidecar.requests, []);
});

/** The state a sidecar that lists ACP agents answers: a made-up agent nobody has checked. */
const STATE_WITH_AGENT = {
  ...STATE,
  providers: {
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
      reason: "Install @acme/omega-cli to enable Omega.",
      code: "acp_cli_missing",
      label: "Omega",
      tier: "acp",
      npmPackage: "@acme/omega-cli",
    },
  },
  logins: {
    ...STATE.logins,
    zeta: { status: "unchecked" },
    omega: { status: "unchecked" },
  },
};

void test("relays every provider's status in the sidecar's order, and the agents' logins with the unchecked one (fails a schema that keeps only Claude and Codex)", async () => {
  reset();
  answer("GET", "/onboarding", 200, STATE_WITH_AGENT);
  const result = await new harness.routes.AIOnboardingController().state();
  const body = bodyOf(StateSchema, result);
  assert.deepEqual(Object.keys(body.providers), [
    "claude",
    "codex",
    "zeta",
    "omega",
  ]);
  assert.deepEqual(body.providers, STATE_WITH_AGENT.providers);
  assert.deepEqual(body.logins.zeta, { status: "unchecked" });
  assert.deepEqual(body.logins.omega, { status: "unchecked" });
});

void test("relays an agent that signed in through its own CLI", async () => {
  reset();
  const signedIn = {
    ...STATE_WITH_AGENT,
    logins: {
      ...STATE_WITH_AGENT.logins,
      zeta: { status: "signed-in", source: "agent-cli" },
    },
  };
  answer("GET", "/onboarding", 200, signedIn);
  const result = await new harness.routes.AIOnboardingController().state();
  assert.deepEqual(bodyOf(StateSchema, result).logins.zeta, {
    status: "signed-in",
    source: "agent-cli",
  });
});

void test("answers 502 when an agent's login has a shape the popup does not read", async () => {
  reset();
  answer("GET", "/onboarding", 200, {
    ...STATE_WITH_AGENT,
    logins: { ...STATE_WITH_AGENT.logins, zeta: { status: "maybe" } },
  });
  const result = await new harness.routes.AIOnboardingController().state();
  assert.equal(result.getStatus(), 502);
});

void test("relays the ACP check with the agent's name alone and answers the state uncached", async () => {
  reset();
  const checked = {
    ...STATE_WITH_AGENT,
    logins: {
      ...STATE_WITH_AGENT.logins,
      zeta: { status: "signed-in", source: "agent-cli" },
    },
  };
  answer("POST", "/onboarding/acp-check", 200, checked);
  const result = await new harness.routes.AIOnboardingController().acpCheck({
    provider: "zeta",
    unexpected: "dropped",
  });
  assert.deepEqual(bodyOf(JsonSchema, result), checked);
  assert.equal(result.getHeaders()["Cache-Control"], NO_STORE);
  assert.deepEqual(
    sidecar.requests.map(({ method, path, body }) => ({ method, path, body })),
    [
      {
        method: "POST",
        path: "/onboarding/acp-check",
        body: { provider: "zeta" },
      },
    ],
  );
});

void test("refuses an ACP check without a provider name before the sidecar, and relays the sidecar's 400 for a name it does not list", async () => {
  reset();
  const controller = new harness.routes.AIOnboardingController();
  for (const body of [undefined, {}, { provider: "" }, { provider: 3 }]) {
    const refused = await controller.acpCheck(body);
    assert.equal(refused.getStatus(), 400, JSON.stringify(body));
  }
  assert.deepEqual(sidecar.requests, []);
  answer("POST", "/onboarding/acp-check", 400, "Not an ACP agent.");
  const notAnAgent = await controller.acpCheck({ provider: "claude" });
  assert.equal(notAnAgent.getStatus(), 400);
  assert.equal(sidecar.requests.length, 1);
});

void test("answers 503 to an ACP check while the sidecar is down", async () => {
  reset();
  sidecar.isDown = true;
  const result = await new harness.routes.AIOnboardingController().acpCheck({
    provider: "zeta",
  });
  assert.equal(result.getStatus(), 503);
  assert.equal(result.getHeaders()["Cache-Control"], NO_STORE);
});
