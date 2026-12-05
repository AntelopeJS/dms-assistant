import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS } from "../../src/constants/settings.js";
import { SetSettingsMsg } from "../../src/protocol/messages.js";
import {
  mergeSettings,
  parseSettings,
} from "../../src/state/settings-store.js";

const IGNORED_GLOBAL_MODES = ["normal", "auto", "acceptEdits", "plan"] as const;

interface StoredFile {
  mode?: string;
  defaultModes?: ModesBody;
}

interface ModesBody {
  claude?: string;
  codex?: string;
}

function storedModes(stored: StoredFile) {
  return parseSettings(JSON.stringify(stored)).defaultModes;
}

describe("v2 settings", () => {
  it("defaults every new field", () => {
    expect(parseSettings("{}")).toEqual(DEFAULT_SETTINGS);
    expect(DEFAULT_SETTINGS).toMatchObject({
      alwaysAskDependencies: true,
      alwaysAskBlockRemoval: true,
      requestTimeoutMinutes: 5,
      notifyRequests: true,
      checkpointRetentionDays: 30,
    });
  });

  it("merges a partial change and keeps what it does not accept", () => {
    const merged = mergeSettings(DEFAULT_SETTINGS, {
      requestTimeoutMinutes: 15,
      checkpointRetentionDays: 12,
      defaultModes: { codex: "full-auto" },
    });
    expect(merged).toMatchObject({
      requestTimeoutMinutes: 15,
      checkpointRetentionDays: 30,
      defaultModes: { claude: "auto", codex: "normal" },
    });
  });
});

describe("default mode per provider", () => {
  it("starts a fresh install in Auto review on Claude Code and Ask first on Codex", () => {
    expect(storedModes({})).toEqual({ claude: "auto", codex: "normal" });
  });

  it.each(IGNORED_GLOBAL_MODES)(
    "ignores a top-level mode (%s) saved before the default was per provider (fails a reader that still seeds the providers from it)",
    (mode) => {
      expect(storedModes({ mode })).toEqual(DEFAULT_SETTINGS.defaultModes);
    },
  );

  it("keeps Ask first on Claude Code when a per-provider file chooses it", () => {
    expect(storedModes({ defaultModes: { claude: "normal" } })).toEqual({
      claude: "normal",
      codex: "normal",
    });
  });

  it("reads Auto review as Codex's default from the file (fails a reader that still refuses it on Codex)", () => {
    expect(
      storedModes({ defaultModes: { claude: "plan", codex: "auto" } }),
    ).toEqual({ claude: "plan", codex: "auto" });
  });

  it("ignores a mode no provider has in the file and keeps the other provider's default", () => {
    expect(
      storedModes({ defaultModes: { claude: "plan", codex: "full-auto" } }),
    ).toEqual({ claude: "plan", codex: "normal" });
  });

  it("changes one provider's default without touching the other's", () => {
    const current = {
      ...DEFAULT_SETTINGS,
      defaultModes: { claude: "acceptEdits", codex: "acceptEdits" },
    } as const;
    expect(
      mergeSettings(current, { defaultModes: { codex: "plan" } }).defaultModes,
    ).toEqual({ claude: "acceptEdits", codex: "plan" });
    expect(
      mergeSettings(current, { defaultModes: { claude: "auto" } }).defaultModes,
    ).toEqual({ claude: "auto", codex: "acceptEdits" });
  });

  it("takes Auto review as a default on both providers from the chat, and refuses a mode no provider has (fails a schema that keeps the Codex list short)", () => {
    const parse = (defaultModes: ModesBody) =>
      SetSettingsMsg.safeParse({ type: "set_settings", defaultModes }).success;
    expect(parse({ codex: "auto" })).toBe(true);
    expect(parse({ claude: "auto" })).toBe(true);
    expect(parse({ codex: "full-auto" })).toBe(false);
  });
});
