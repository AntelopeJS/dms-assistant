import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import type { SettingsPatchType } from "../../src/protocol/messages.js";
import { createHttpServer } from "../../src/server/http.js";
import { createConversationStore } from "../../src/state/conversations.js";
import type { ProductionProfile } from "../../src/state/production-profile.js";
import { createSettingsStore } from "../../src/state/settings-store.js";
import { createStore } from "../../src/state/store.js";

const CLIENT_TOKEN = "settings-locked-credential";
const PROFILE: ProductionProfile = {
  subscription: "server",
  provider: "claude",
  model: "claude-opus-5-5",
  thinking: "medium",
  requestTimeoutMinutes: 5,
  notifyRequests: true,
};

const SettingsSchema = z.looseObject({
  thinking: z.string(),
  generationMode: z.string(),
  lockedKeys: z.array(z.string()),
});

let closeAll: (() => Promise<void>) | undefined;
afterEach(() => closeAll?.());

async function start(profile: ProductionProfile | undefined) {
  const directory = await mkdtemp(join(tmpdir(), "dms-assistant-locked-"));
  const conversationStore = createConversationStore({
    store: createStore({ filePath: join(directory, "state.json") }),
  });
  const settingsStore = createSettingsStore({
    filePath: join(directory, "settings.json"),
    profile,
  });
  await settingsStore.load();
  const { server, port } = await createHttpServer({
    hostProjectRoot: process.cwd(),
    clientToken: CLIENT_TOKEN,
    port: 0,
    conversationStore,
    settingsStore,
    settingsApplier: { apply: (next) => settingsStore.set(next) },
    productionProfile: profile,
  });
  closeAll = async () => {
    await new Promise<void>((done) => server.close(() => done()));
    await rm(directory, { recursive: true, force: true });
  };
  return `http://127.0.0.1:${port}`;
}

function put(base: string, body: SettingsPatchType) {
  return fetch(`${base}/settings`, {
    method: "PUT",
    headers: {
      Authorization: `Bearer ${CLIENT_TOKEN}`,
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
  });
}

describe("PUT /settings under a production profile", () => {
  it("refuses a locked key with locked_by_config instead of storing it", async () => {
    const base = await start(PROFILE);
    const response = await put(base, { thinking: "off" });
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "locked_by_config" });
  });

  it("refuses the whole patch, so an unlocked key beside a locked one is not half applied", async () => {
    const base = await start(PROFILE);
    await put(base, { thinking: "off", generationMode: "safe" });
    const read = await fetch(`${base}/settings`, {
      headers: { Authorization: `Bearer ${CLIENT_TOKEN}` },
    });
    expect(SettingsSchema.parse(await read.json()).generationMode).toBe("vibe");
  });

  it("still writes an unlocked key", async () => {
    const base = await start(PROFILE);
    const response = await put(base, { generationMode: "safe" });
    expect(response.status).toBe(200);
    const body = SettingsSchema.parse(await response.json());
    expect(body.generationMode).toBe("safe");
    expect(body.thinking).toBe("medium");
  });

  it("accepts a locked key sent back at the value it already has", async () => {
    const base = await start(PROFILE);
    const response = await put(base, { thinking: "medium" });
    expect(response.status).toBe(200);
  });

  it("names the locked keys on the settings it answers", async () => {
    const base = await start(PROFILE);
    const response = await put(base, { generationMode: "safe" });
    expect(SettingsSchema.parse(await response.json()).lockedKeys).toEqual(
      expect.arrayContaining(["provider", "thinking", "claudeModel"]),
    );
  });

  it("locks nothing in development", async () => {
    const base = await start(undefined);
    const response = await put(base, { thinking: "off" });
    expect(response.status).toBe(200);
    const body = SettingsSchema.parse(await response.json());
    expect(body.thinking).toBe("off");
    expect(body.lockedKeys).toEqual([]);
  });
});
