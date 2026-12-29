import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { CLAUDE_CREDENTIAL_ENV_VARS } from "../../src/constants/onboarding.js";
import type { ProductionProfile } from "../../src/state/production-profile.js";
import {
  signInForTests,
  useTemporaryConfigHome,
} from "../helpers/chatgpt-auth.js";
import { startHttpHarness } from "../helpers/http-harness.js";

const CLIENT_TOKEN = "status-access-credential";

const StatusSchema = z.looseObject({
  access: z.object({
    production: z.boolean(),
    subscription: z.enum(["member", "server", "machine"]),
    configured: z.boolean(),
  }),
});

function profile(overrides: Partial<ProductionProfile>): ProductionProfile {
  return {
    subscription: "server",
    provider: "claude",
    model: "claude-opus-5-5",
    thinking: "medium",
    requestTimeoutMinutes: 5,
    notifyRequests: true,
    ...overrides,
  };
}

let restoreConfigHome: () => void;
let closeAll: (() => Promise<void>) | undefined;

beforeEach(() => {
  restoreConfigHome = useTemporaryConfigHome();
  vi.stubEnv("HOME", process.env.XDG_CONFIG_HOME);
  for (const name of CLAUDE_CREDENTIAL_ENV_VARS) vi.stubEnv(name, "");
});
afterEach(async () => {
  await closeAll?.();
  vi.unstubAllEnvs();
  restoreConfigHome();
});

async function accessOf(chosen: ProductionProfile | undefined) {
  const running = await startHttpHarness({
    tmpPrefix: "dms-assistant-access-",
    clientToken: CLIENT_TOKEN,
    productionProfile: chosen,
  });
  closeAll = running.close;
  const response = await fetch(`${running.base}/status`, {
    headers: { Authorization: `Bearer ${CLIENT_TOKEN}` },
  });
  return StatusSchema.parse(await response.json()).access;
}

describe("/status access", () => {
  it("reports the machine's own subscription in development", async () => {
    expect(await accessOf(undefined)).toEqual({
      production: false,
      subscription: "machine",
      configured: true,
    });
  });

  it("reports member mode as configured: the member's credential is the backend's to check", async () => {
    expect(await accessOf(profile({ subscription: "member" }))).toEqual({
      production: true,
      subscription: "member",
      configured: true,
    });
  });

  it("is not configured in server mode while the machine holds no Claude credential", async () => {
    const access = await accessOf(profile({ provider: "claude" }));
    expect(access).toEqual({
      production: true,
      subscription: "server",
      configured: false,
    });
  });

  it("is configured in server mode once a Claude credential is in the environment", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "sk-ant-machine");
    expect((await accessOf(profile({ provider: "claude" }))).configured).toBe(
      true,
    );
  });

  it("follows the configured provider, not whichever one the machine is signed in to", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "sk-ant-machine");
    expect((await accessOf(profile({ provider: "codex" }))).configured).toBe(
      false,
    );
    await closeAll?.();
    await signInForTests();
    expect((await accessOf(profile({ provider: "codex" }))).configured).toBe(
      true,
    );
  });
});
