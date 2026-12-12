import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createConversationModes } from "../../src/agent/conversation-modes.js";
import {
  conversationSettings,
  defaultModeOf,
} from "../../src/agent/effective-mode.js";
import { setBuilderAvailable } from "../../src/builder/capability.js";
import { ACP_AGENT_NAMES } from "../../src/constants/acp-agents.js";
import { DEFAULT_SETTINGS } from "../../src/constants/settings.js";
import { createConversationStore } from "../../src/state/conversations.js";
import {
  mergeSettings,
  parseSettings,
} from "../../src/state/settings-store.js";
import type { SettingsStore } from "../../src/state/settings-store.js";
import type { AppSettings } from "../../src/state/settings-types.js";
import {
  NATIVE_PROVIDER_NAMES,
  type ProviderName,
  type StoredState,
} from "../../src/state/types.js";

beforeEach(() => setBuilderAvailable(true));
afterEach(() => setBuilderAvailable(false));

const PLAN_AND_SAFE = {
  mode: "plan",
  generationMode: "safe",
  assistant: "builder",
} as const;

function settingsFor(provider: ProviderName): AppSettings {
  return { ...DEFAULT_SETTINGS, provider };
}

describe.each(ACP_AGENT_NAMES)("effective modes on %s", (agent) => {
  it("runs Plan as Ask first and Safe as Code, whatever the conversation chose (fails a table that lets a plan or a builder-only scope reach an agent that writes files itself)", () => {
    expect(
      conversationSettings(settingsFor(agent), PLAN_AND_SAFE),
    ).toMatchObject({ mode: "normal", generationMode: "vibe" });
  });

  it.each(["normal", "auto", "acceptEdits"] as const)(
    "leaves %s and Code as they are (fails a table that turns every mode of an ACP agent into Ask first)",
    (mode) => {
      expect(
        conversationSettings(settingsFor(agent), {
          mode,
          generationMode: "vibe",
          assistant: "builder",
        }),
      ).toMatchObject({ mode, generationMode: "vibe" });
    },
  );

  it("starts a conversation in the one default mode every ACP agent shares (fails a lookup that gives each agent a default of its own)", () => {
    const settings = {
      ...settingsFor(agent),
      defaultModes: { claude: "auto", codex: "plan", acp: "acceptEdits" },
    } as const;
    expect(defaultModeOf(settings)).toBe("acceptEdits");
  });
});

describe.each(NATIVE_PROVIDER_NAMES)("effective modes on %s", (provider) => {
  it("keeps Plan and Safe: only the second tier loses them (fails a table that takes Plan from Claude or Safe from Codex)", () => {
    expect(
      conversationSettings(settingsFor(provider), PLAN_AND_SAFE),
    ).toMatchObject({ mode: "plan", generationMode: "safe" });
  });

  it("starts a conversation in its own default mode, not the ACP one (fails a lookup that gives a native provider the ACP default)", () => {
    expect(
      defaultModeOf({
        ...settingsFor(provider),
        defaultModes: { claude: "plan", codex: "auto", acp: "acceptEdits" },
      }),
    ).toBe(provider === "claude" ? "plan" : "auto");
  });
});

function build(provider: ProviderName) {
  let current: AppSettings = settingsFor(provider);
  const settings: SettingsStore = {
    get: () => current,
    lockedKeys: () => [],
    set: (next) => {
      current = next;
    },
    load: () => Promise.resolve(),
    flush: () => Promise.resolve(),
  };
  const conversationStore = createConversationStore({
    store: {
      read: async (): Promise<StoredState> => ({ conversations: {} }),
      write: () => {},
      flush: async () => {},
      setAsideIds: () => [],
      setAsideOwnedBy: () => [],
      dropSetAside: () => {},
    },
  });
  const modes = createConversationModes({
    conversationStore,
    settingsStore: settings,
    defaultAssistant: "builder",
    onChanged: () => {},
  });
  return { modes, settings };
}

describe("the conversation's modes on the wire", () => {
  it("reports the effective modes on an ACP agent and every consumer reads the same ones (fails a wire event that says Plan while the turn runs Ask first)", () => {
    const { modes, settings } = build("opencode");
    modes.update("c1", PLAN_AND_SAFE);
    const wire = modes.describe("c1");
    expect(wire).toEqual({
      conversationId: "c1",
      mode: "normal",
      generationMode: "vibe",
      assistant: "builder",
    });
    expect(modes.state("c1")).toEqual({
      mode: "normal",
      generationMode: "vibe",
      assistant: "builder",
    });
    expect(modes.settingsFor("c1", settings.get())).toMatchObject({
      mode: wire.mode,
      generationMode: wire.generationMode,
    });
  });

  it("gives the conversation its Plan and Safe back when the provider is native again, since the choice was kept (fails a store that overwrites the choice with the effective value)", () => {
    const { modes, settings } = build("opencode");
    modes.update("c1", PLAN_AND_SAFE);
    settings.set({ ...settings.get(), provider: "claude" });
    expect(modes.describe("c1")).toMatchObject(PLAN_AND_SAFE);
  });
});

describe("the default mode of the ACP agents", () => {
  it("is Ask first on a fresh install (fails a default of Auto review for an agent that cannot be reviewed)", () => {
    expect(parseSettings("{}").defaultModes.acp).toBe("normal");
  });

  it("refuses Plan, keeping the mode it had (fails a store that lets an ACP agent start every chat in a plan it cannot hold)", () => {
    const current = {
      ...DEFAULT_SETTINGS,
      defaultModes: { ...DEFAULT_SETTINGS.defaultModes, acp: "acceptEdits" },
    } as const;
    expect(
      mergeSettings(current, { defaultModes: { acp: "plan" } }).defaultModes
        .acp,
    ).toBe("acceptEdits");
    expect(
      parseSettings(JSON.stringify({ defaultModes: { acp: "plan" } }))
        .defaultModes.acp,
    ).toBe("normal");
  });

  it("takes the other modes, and leaves the native providers' defaults alone (fails a merge that resets the native providers' defaults)", () => {
    const merged = mergeSettings(DEFAULT_SETTINGS, {
      defaultModes: { acp: "auto" },
    });
    expect(merged.defaultModes).toEqual({
      ...DEFAULT_SETTINGS.defaultModes,
      acp: "auto",
    });
  });
});
