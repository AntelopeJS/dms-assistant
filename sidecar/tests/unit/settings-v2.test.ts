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
  acp?: string;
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
      defaultModes: { claude: "auto", codex: "normal", acp: "normal" },
    });
  });
});

describe("default mode per provider", () => {
  it("starts a fresh install in Auto review on Claude Code and Ask first on Codex", () => {
    expect(storedModes({})).toEqual({
      claude: "auto",
      codex: "normal",
      acp: "normal",
    });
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
      acp: "normal",
    });
  });

  it("reads Auto review as Codex's default from the file (fails a reader that still refuses it on Codex)", () => {
    expect(
      storedModes({ defaultModes: { claude: "plan", codex: "auto" } }),
    ).toEqual({ claude: "plan", codex: "auto", acp: "normal" });
  });

  it("ignores a mode no provider has in the file and keeps the other provider's default", () => {
    expect(
      storedModes({ defaultModes: { claude: "plan", codex: "full-auto" } }),
    ).toEqual({ claude: "plan", codex: "normal", acp: "normal" });
  });

  it("changes one provider's default without touching the other's", () => {
    const current = {
      ...DEFAULT_SETTINGS,
      defaultModes: {
        claude: "acceptEdits",
        codex: "acceptEdits",
        acp: "acceptEdits",
      },
    } as const;
    expect(
      mergeSettings(current, { defaultModes: { codex: "plan" } }).defaultModes,
    ).toEqual({ claude: "acceptEdits", codex: "plan", acp: "acceptEdits" });
    expect(
      mergeSettings(current, { defaultModes: { claude: "auto" } }).defaultModes,
    ).toEqual({ claude: "auto", codex: "acceptEdits", acp: "acceptEdits" });
  });

  it("takes Auto review as a default on both providers from the chat, and refuses a mode no provider has (fails a schema that keeps the Codex list short)", () => {
    const parse = (defaultModes: ModesBody) =>
      SetSettingsMsg.safeParse({ type: "set_settings", defaultModes }).success;
    expect(parse({ codex: "auto" })).toBe(true);
    expect(parse({ claude: "auto" })).toBe(true);
    expect(parse({ codex: "full-auto" })).toBe(false);
  });
});

describe("Codex model and effort", () => {
  it("leave the choice to Codex on a fresh install (fails a default that names a model)", () => {
    expect(parseSettings("{}")).toMatchObject({
      codexModel: null,
      codexEffort: null,
    });
  });

  it("read a model and an effort from the file, and ignore a blank or non-text value as the default (fails a reader that keeps a blank name, which Codex would refuse)", () => {
    expect(
      parseSettings('{"codexModel":"gpt-6","codexEffort":"high"}'),
    ).toMatchObject({ codexModel: "gpt-6", codexEffort: "high" });
    expect(parseSettings('{"codexModel":"  ","codexEffort":7}')).toMatchObject({
      codexModel: null,
      codexEffort: null,
    });
  });

  it("go back to Codex's own choice when the update says null, and stay when it says nothing (fails a merge that cannot clear the choice)", () => {
    const chosen = {
      ...DEFAULT_SETTINGS,
      codexModel: "gpt-6",
      codexEffort: "high",
    };
    expect(mergeSettings(chosen, { codexModel: null })).toMatchObject({
      codexModel: null,
      codexEffort: "high",
    });
    expect(mergeSettings(chosen, { thinking: "low" })).toMatchObject({
      codexModel: "gpt-6",
      codexEffort: "high",
    });
  });

  it("are taken from the chat as text or null, and a blank or a number is refused (fails a schema that lets a blank name through)", () => {
    const accepts = (fields: Record<string, string | number | null>) =>
      SetSettingsMsg.safeParse({ type: "set_settings", ...fields }).success;
    expect(accepts({ codexModel: "gpt-6", codexEffort: "high" })).toBe(true);
    expect(accepts({ codexModel: null, codexEffort: null })).toBe(true);
    expect(accepts({ codexModel: "" })).toBe(false);
    expect(accepts({ codexEffort: 3 })).toBe(false);
  });
});
