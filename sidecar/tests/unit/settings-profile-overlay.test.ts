import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS } from "../../src/constants/settings.js";
import type { ProductionProfile } from "../../src/state/production-profile.js";
import { createSettingsStore } from "../../src/state/settings-store.js";

const SERVER_PROFILE: ProductionProfile = {
  subscription: "server",
  provider: "codex",
  model: "gpt-5.5",
  thinking: "high",
  requestTimeoutMinutes: 30,
  notifyRequests: false,
};
const MEMBER_PROFILE: ProductionProfile = {
  ...SERVER_PROFILE,
  subscription: "member",
};

let directory: string;
let filePath: string;

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "dms-assistant-overlay-"));
  filePath = join(directory, "settings.json");
});
afterEach(() => rm(directory, { recursive: true, force: true }));

async function storeWith(profile: ProductionProfile | undefined) {
  const store = createSettingsStore({ filePath, profile });
  await store.load();
  return store;
}

describe("the settings overlay of a production profile", () => {
  it("forces the profile's values over what the file holds", async () => {
    await writeFile(
      filePath,
      JSON.stringify({ provider: "claude", thinking: "off", claudeModel: "x" }),
    );
    const settings = (await storeWith(SERVER_PROFILE)).get();
    expect(settings).toMatchObject({
      provider: "codex",
      claudeModel: "gpt-5.5",
      codexModel: "gpt-5.5",
      thinking: "high",
      requestTimeoutMinutes: 30,
      notifyRequests: false,
    });
  });

  it("leaves the provider to the member's credential in member mode", async () => {
    await writeFile(filePath, JSON.stringify({ provider: "claude" }));
    const store = await storeWith(MEMBER_PROFILE);
    expect(store.get().provider).toBe("claude");
    expect(store.lockedKeys()).not.toContain("provider");
    expect(store.get().thinking).toBe("high");
  });

  it("changes nothing in development", async () => {
    const store = await storeWith(undefined);
    expect(store.get()).toEqual(DEFAULT_SETTINGS);
    expect(store.lockedKeys()).toEqual([]);
  });

  it("never writes the profile's values into the settings file", async () => {
    const stored = { thinking: "low", claudeModel: "stored-model" };
    await writeFile(filePath, JSON.stringify(stored));
    const store = await storeWith(SERVER_PROFILE);
    store.set({ ...store.get(), generationMode: "safe", thinking: "off" });
    await store.flush();
    const onDisk: unknown = JSON.parse(await readFile(filePath, "utf8"));
    expect(onDisk).toMatchObject({
      generationMode: "safe",
      thinking: "low",
      claudeModel: "stored-model",
    });
    expect(store.get().thinking).toBe("high");
  });
});
