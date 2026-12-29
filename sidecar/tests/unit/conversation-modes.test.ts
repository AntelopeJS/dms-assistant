import { afterEach, describe, expect, it } from "vitest";
import { setBuilderAvailable } from "../../src/builder/capability.js";
import type { ConversationStore } from "../../src/state/conversations.js";
import { buildConversationModes as build } from "../helpers/conversation-modes.js";

const CONVERSATION_ID = "conv-modes";
const OTHER_CONVERSATION_ID = "conv-modes-other";

function startChat(conversationStore: ConversationStore, id: string): void {
  conversationStore.appendMessage(id, {
    role: "user",
    content: "hi",
    timestampMs: 1,
  });
}

afterEach(() => {
  setBuilderAvailable(false);
});

describe("conversation modes", () => {
  it("defaults a new chat to the settings, then pins them on its first turn", () => {
    const { modes, conversationStore, settings } = build({
      defaultModes: { claude: "plan", codex: "normal", acp: "normal" },
      generationMode: "vibe",
    });
    expect(modes.describe(CONVERSATION_ID)).toStrictEqual({
      conversationId: CONVERSATION_ID,
      mode: "plan",
      generationMode: "vibe",
      assistant: "builder",
    });
    startChat(conversationStore, CONVERSATION_ID);
    modes.pinDefaults(CONVERSATION_ID);
    settings.set({
      ...settings.get(),
      defaultModes: { claude: "acceptEdits", codex: "normal", acp: "normal" },
    });
    expect(modes.state(CONVERSATION_ID).mode).toBe("plan");
  });

  it("starts a fresh chat in Auto review on Claude Code and Ask first on Codex", () => {
    const { modes, settings } = build();
    expect(modes.describe(CONVERSATION_ID).mode).toBe("auto");
    settings.set({ ...settings.get(), provider: "codex" });
    expect(modes.describe(OTHER_CONVERSATION_ID).mode).toBe("normal");
  });

  it("keeps a chat in Auto review on Codex as on Claude Code (fails a reader that falls back to Ask first on one provider)", () => {
    const { modes, conversationStore, settings } = build();
    startChat(conversationStore, CONVERSATION_ID);
    modes.pinDefaults(CONVERSATION_ID);
    settings.set({ ...settings.get(), provider: "codex" });
    expect(modes.describe(CONVERSATION_ID).mode).toBe("auto");
    expect(modes.settingsFor(CONVERSATION_ID, settings.get()).mode).toBe(
      "auto",
    );
    settings.set({ ...settings.get(), provider: "claude" });
    expect(modes.describe(CONVERSATION_ID).mode).toBe("auto");
  });

  it("pins the mode a chat chose, not the one the current provider reads", () => {
    const { modes, conversationStore, settings } = build();
    modes.update(CONVERSATION_ID, { mode: "auto" });
    settings.set({ ...settings.get(), provider: "codex" });
    startChat(conversationStore, CONVERSATION_ID);
    modes.pinDefaults(CONVERSATION_ID);
    settings.set({ ...settings.get(), provider: "claude" });
    expect(modes.state(CONVERSATION_ID).mode).toBe("auto");
  });

  it("keeps a mode chosen before the first message without listing the chat", () => {
    const { modes, conversationStore } = build();
    modes.update(CONVERSATION_ID, { mode: "acceptEdits" });
    expect(conversationStore.list(null)).toEqual([]);
    expect(modes.state(CONVERSATION_ID).mode).toBe("acceptEdits");
    startChat(conversationStore, CONVERSATION_ID);
    modes.pinDefaults(CONVERSATION_ID);
    expect(conversationStore.get(CONVERSATION_ID)?.mode).toBe("acceptEdits");
  });
});
