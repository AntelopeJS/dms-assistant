import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import {
  ACP_AGENT_NAMES,
  ACP_AGENTS,
  type AcpAgentName,
} from "../../src/constants/acp-agents.js";
import { ProviderStatusMapSchema } from "../../src/protocol/provider-status.js";
import { createHttpServer } from "../../src/server/http.js";
import { createConversationStore } from "../../src/state/conversations.js";
import {
  createSettingsStore,
  type SettingsStore,
} from "../../src/state/settings-store.js";
import { createStore } from "../../src/state/store.js";
import { PROVIDER_NAMES } from "../../src/state/types.js";
import {
  acpMissing,
  acpSignedOut,
  resetMockAcp,
  useMockAcp,
} from "../helpers/acp-fixtures.js";

const CLIENT_TOKEN = "acp-onboarding-credential";

interface Running {
  base: string;
  settingsStore: SettingsStore;
  close: () => Promise<void>;
}

async function start(): Promise<Running> {
  const directory = await mkdtemp(join(tmpdir(), "dms-assistant-acp-route-"));
  const conversationStore = createConversationStore({
    store: createStore({ filePath: join(directory, "state.json") }),
  });
  const settingsStore = createSettingsStore({
    filePath: join(directory, "settings.json"),
  });
  const { server, port } = await createHttpServer({
    hostProjectRoot: directory,
    clientToken: CLIENT_TOKEN,
    port: 0,
    conversationStore,
    settingsStore,
    settingsApplier: { apply: (next) => settingsStore.set(next) },
  });
  return {
    base: `http://127.0.0.1:${port}`,
    settingsStore,
    close: async () => {
      await new Promise<void>((done) => server.close(() => done()));
      await rm(directory, { recursive: true, force: true, maxRetries: 5 });
    },
  };
}

function call(
  running: Running,
  method: string,
  path: string,
  body?: Record<string, string | Record<string, string>>,
) {
  return fetch(`${running.base}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${CLIENT_TOKEN}`,
      "content-type": "application/json",
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

const LoginSchema = z.looseObject({ status: z.string() });
const OnboardingSchema = z.looseObject({
  providers: ProviderStatusMapSchema,
  logins: z.record(z.enum(PROVIDER_NAMES), LoginSchema),
});
const SettingsSchema = z.looseObject({ providers: ProviderStatusMapSchema });

async function onboarding(running: Running) {
  const response = await call(running, "GET", "/onboarding");
  expect(response.status).toBe(200);
  return OnboardingSchema.parse(await response.json());
}

async function check(running: Running, provider: string) {
  return call(running, "POST", "/onboarding/acp-check", { provider });
}

let running: Running;

beforeEach(async () => {
  useMockAcp();
  running = await start();
});

afterEach(async () => {
  await running.close();
  resetMockAcp();
});

describe("the ACP statuses of the settings and the onboarding", () => {
  it("lists every provider in the order the dashboards show them, each with its label and tier (fails a settings route that lists only the native providers)", async () => {
    const settings = SettingsSchema.parse(
      await (await call(running, "GET", "/settings")).json(),
    );
    expect(Object.keys(settings.providers)).toEqual([...PROVIDER_NAMES]);
    for (const agent of ACP_AGENT_NAMES) {
      const { label, npmPackage, signInCommand } = ACP_AGENTS[agent];
      expect(settings.providers[agent]).toEqual({
        available: true,
        label,
        tier: "acp",
        signInCommand,
        npmPackage,
      });
    }
    expect(settings.providers.claude).toMatchObject({
      label: "Anthropic (Claude)",
      tier: "native",
    });
  });

  it("sends the onboarding the same statuses as the settings (fails an onboarding that computes its statuses apart)", async () => {
    acpMissing("gemini");
    const settings = SettingsSchema.parse(
      await (await call(running, "GET", "/settings")).json(),
    );
    expect((await onboarding(running)).providers).toEqual(settings.providers);
    expect(settings.providers.gemini).toMatchObject({
      available: false,
      code: "acp_cli_missing",
    });
  });
});

describe("the logins of the ACP agents", () => {
  it("starts every agent unchecked, since only the agent can say it holds a sign-in (fails an onboarding that reports an agent nobody started as signed in or out)", async () => {
    const { logins } = await onboarding(running);
    for (const agent of ACP_AGENT_NAMES) {
      expect(logins[agent]).toEqual({ status: "unchecked" });
    }
  });

  it.each(ACP_AGENT_NAMES)(
    "records %s as signed out once a check finds it so, then as signed in once it accepts, and leaves the others unchecked (fails a check route that answers without recording, or records for every agent)",
    async (agent: AcpAgentName) => {
      acpSignedOut(agent);
      const afterOut = OnboardingSchema.parse(
        await (await check(running, agent)).json(),
      );
      expect(afterOut.logins[agent]).toEqual({ status: "signed-out" });
      expect(afterOut.providers[agent]).toMatchObject({
        available: false,
        code: "acp_not_signed_in",
      });
      for (const other of ACP_AGENT_NAMES.filter((name) => name !== agent)) {
        expect(afterOut.logins[other]).toEqual({ status: "unchecked" });
      }
      acpSignedOut();
      const afterIn = OnboardingSchema.parse(
        await (await check(running, agent)).json(),
      );
      expect(afterIn.logins[agent]).toEqual({
        status: "signed-in",
        source: "agent-cli",
      });
      expect(afterIn.providers[agent].available).toBe(true);
    },
  );

  it("refuses to check a provider that is not an ACP agent, and one it does not know (fails a route that starts a process for a name it was sent)", async () => {
    for (const provider of ["claude", "codex", "mistral"]) {
      expect((await check(running, provider)).status).toBe(400);
    }
    expect((await call(running, "POST", "/onboarding/acp-check")).status).toBe(
      400,
    );
  });

  it("refuses a caller without the client credential (fails a route left open to any local program)", async () => {
    const response = await fetch(`${running.base}/onboarding/acp-check`, {
      method: "POST",
      body: JSON.stringify({ provider: "gemini" }),
    });
    expect(response.status).toBe(401);
  });
});

describe("choosing an ACP agent", () => {
  it("takes any listed agent as the provider, from the onboarding and from the settings (fails a schema that knows only Claude and Codex)", async () => {
    expect(
      (
        await call(running, "POST", "/onboarding/provider", {
          provider: "gemini",
        })
      ).status,
    ).toBe(200);
    expect(running.settingsStore.get().provider).toBe("gemini");
    const response = await call(running, "PUT", "/settings", {
      provider: "opencode",
    });
    expect(response.status).toBe(200);
    expect(running.settingsStore.get().provider).toBe("opencode");
  });

  it("keeps one default mode for every ACP agent, and refuses Plan for it (fails a settings route that lets an agent that cannot plan start every chat in Plan)", async () => {
    const accepted = await call(running, "PUT", "/settings", {
      defaultModes: { acp: "acceptEdits" },
    });
    expect(accepted.status).toBe(200);
    expect(running.settingsStore.get().defaultModes.acp).toBe("acceptEdits");
    const refused = await call(running, "PUT", "/settings", {
      defaultModes: { acp: "plan" },
    });
    expect(refused.status).toBe(400);
    expect(running.settingsStore.get().defaultModes.acp).toBe("acceptEdits");
  });
});
