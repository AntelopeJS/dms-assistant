const assert = require("node:assert/strict");
const { afterEach, test } = require("node:test");
const { z } = require("zod");
const {
  OWNER,
  answer,
  bodyOf,
  reset,
  sidecar,
  useRouteHarness,
} = require("./helpers/route-harness.cjs");

const harness = useRouteHarness();

const MEMBER = { _id: "user-2", name: "Ada", email: "ada@acme.test" };
const OWNER_USER = { ...OWNER, owner: true };
const MY_AGENTS = "/me/agents";

afterEach(() => harness.routes.dmsAi.setDmsAiPort(undefined));

/**
 * @param {{ read?: false | "structure" | "data", act?: boolean, subscription?: "member" | "server", linked?: "claude" | "codex" } | "throws" | "no-subpath"} state
 */
function dms(state) {
  if (state === "no-subpath") {
    harness.routes.dmsAi.setDmsAiPort(undefined);
    return;
  }
  harness.routes.dmsAi.setDmsAiPort({
    getConfig: async () => ({
      analyst: "data",
      actions: false,
      subscription: "member",
    }),
    getMemberCredential: async () => undefined,
    getMemberState: async () => {
      if (state === "throws") throw new Error("dms down");
      return { read: "data", act: false, subscription: "member", ...state };
    },
    myAgentsPath: MY_AGENTS,
  });
}

/** @param {unknown} access @param {string} [provider] */
function sidecarStatus(access, provider = "claude") {
  answer("GET", "/status", 200, { status: "idle", provider, access });
}

/** @param {{ _id: string }} user */
async function readAccess(user) {
  const result = await new harness.routes.AIAccessController().access({}, user);
  return bodyOf(z.json(), result);
}

void test("answers a production member their own linked agent and what the DMS lets them (fails a route that shows the machine's agent or the owner's rights)", async () => {
  reset();
  sidecar.isDevelopment = false;
  dms({ read: "structure", act: true, linked: "codex" });
  sidecarStatus({ production: true, subscription: "member", configured: true });
  assert.deepEqual(await readAccess(MEMBER), {
    read: "structure",
    act: true,
    subscription: "member",
    provider: "codex",
    linked: true,
    configured: true,
    production: true,
    isOwner: false,
    myAgentsPath: MY_AGENTS,
  });
});

void test("answers a member with no linked subscription as not linked, with no agent (fails a route that falls back to the server's agent)", async () => {
  reset();
  sidecar.isDevelopment = false;
  dms({ read: "data" });
  sidecarStatus(
    { production: true, subscription: "member", configured: true },
    "claude",
  );
  const access = z
    .looseObject({ linked: z.boolean() })
    .parse(await readAccess(MEMBER));
  assert.equal(access.linked, false);
  assert.equal(Object.hasOwn(access, "provider"), false);
});

void test("answers a production server subscription the configured agent, whose credential the sidecar says is missing (fails a route that reports it configured)", async () => {
  reset();
  sidecar.isDevelopment = false;
  dms({ read: "data", subscription: "server" });
  sidecarStatus(
    { production: true, subscription: "server", configured: false },
    "codex",
  );
  assert.deepEqual(await readAccess(OWNER_USER), {
    read: "data",
    act: false,
    subscription: "server",
    provider: "codex",
    linked: true,
    configured: false,
    production: true,
    isOwner: true,
    myAgentsPath: MY_AGENTS,
  });
});

void test("answers a production user nothing to read when the DMS cannot say (fails a route that grants the development defaults in production)", async () => {
  reset();
  sidecar.isDevelopment = false;
  for (const state of ["throws", "no-subpath"]) {
    dms(state);
    sidecarStatus({
      production: true,
      subscription: "member",
      configured: true,
    });
    const access = z
      .looseObject({ read: z.unknown(), act: z.boolean() })
      .parse(await readAccess(MEMBER));
    assert.equal(access.read, false, state);
    assert.equal(access.act, false, state);
  }
});

void test("answers development the machine's subscription, reading data without acting when the DMS has no say (fails a route that reports a member subscription in development)", async () => {
  reset();
  dms("no-subpath");
  sidecarStatus({
    production: false,
    subscription: "machine",
    configured: true,
  });
  assert.deepEqual(await readAccess(OWNER_USER), {
    read: "data",
    act: false,
    subscription: "machine",
    provider: "claude",
    linked: true,
    configured: true,
    production: false,
    isOwner: true,
    myAgentsPath: "/settings/user/ai-agents",
  });
  dms({ read: "structure", act: true });
  sidecarStatus({
    production: false,
    subscription: "machine",
    configured: true,
  });
  const access = z
    .looseObject({ read: z.unknown(), act: z.boolean() })
    .parse(await readAccess(OWNER_USER));
  assert.equal(access.read, "structure");
  assert.equal(access.act, true);
});

void test("answers not configured while the sidecar does not answer", async () => {
  reset();
  sidecar.isDown = true;
  dms({ read: "data" });
  const access = z
    .looseObject({ configured: z.boolean() })
    .parse(await readAccess(OWNER_USER));
  assert.equal(access.configured, false);
});

void test("passes the sidecar's access object through /ai/status, typed (fails a status that drops it or accepts a subscription the sidecar never reports)", async () => {
  reset();
  sidecarStatus({
    production: true,
    subscription: "server",
    configured: false,
  });
  const status = await new harness.routes.AIStatusController().status(
    OWNER_USER,
  );
  assert.deepEqual(bodyOf(z.json(), status).access, {
    production: true,
    subscription: "server",
    configured: false,
  });
  sidecarStatus({
    production: true,
    subscription: "everyone",
    configured: false,
  });
  const wrong = await new harness.routes.AIStatusController().status(
    OWNER_USER,
  );
  assert.equal(Object.hasOwn(bodyOf(z.json(), wrong), "access"), false);
});
