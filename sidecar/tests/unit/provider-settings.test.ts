import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS } from "../../src/constants/settings.js";
import { SetSettingsMsg } from "../../src/protocol/messages.js";
import { getProviderStatuses } from "../../src/providers/registry.js";
import type { ProviderStatus } from "../../src/providers/types.js";
import { parseSettings } from "../../src/state/settings-store.js";
import { PROVIDER_NAMES } from "../../src/state/types.js";

const HOST = { hostProjectRoot: process.cwd() };

const STORED_CODEX = JSON.stringify({
  provider: "codex",
  defaultModes: { claude: "normal", codex: "normal", acp: "normal" },
  thinking: "medium",
  generationMode: "safe",
  allowLocalSkills: false,
});

describe("provider setting", () => {
  it("round-trips through the settings file", () => {
    expect(parseSettings(STORED_CODEX).provider).toBe("codex");
  });

  it("falls back to the default when the stored file omits it", () => {
    const partial = JSON.stringify({ thinking: "low" });
    expect(parseSettings(partial).provider).toBe(DEFAULT_SETTINGS.provider);
  });

  it("rejects an unknown provider name in the stored file", () => {
    const bogus = JSON.stringify({ provider: "mistral", thinking: "low" });
    expect(parseSettings(bogus).provider).toBe(DEFAULT_SETTINGS.provider);
  });

  it("leaves the field undefined when a patch omits it", () => {
    const msg = SetSettingsMsg.parse({
      type: "set_settings",
      thinking: "medium",
    });
    expect(msg.provider).toBeUndefined();
  });

  it("accepts the field when a client sends it", () => {
    const msg = SetSettingsMsg.parse({
      type: "set_settings",
      provider: "codex",
      thinking: "medium",
    });
    expect(msg.provider).toBe("codex");
  });
});

describe("provider availability", () => {
  it("reports a verdict for every known provider", () => {
    const availability = getProviderStatuses(HOST);
    expect(Object.keys(availability).sort()).toEqual(
      [...PROVIDER_NAMES].sort(),
    );
  });

  it("carries a reason on anything it cannot drive", () => {
    const verdicts: ProviderStatus[] = Object.values(getProviderStatuses(HOST));
    for (const verdict of verdicts) {
      if (verdict.available) continue;
      expect(verdict.reason).toBeTypeOf("string");
    }
  });

  it("can always drive Claude, which ships with the sidecar", () => {
    expect(getProviderStatuses(HOST).claude.available).toBe(true);
  });
});
