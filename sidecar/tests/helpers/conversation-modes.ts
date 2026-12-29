import { createConversationModes } from "../../src/agent/conversation-modes.js";
import { DEFAULT_SETTINGS } from "../../src/constants/settings.js";
import { createConversationStore } from "../../src/state/conversations.js";
import type { AppSettings } from "../../src/state/settings-types.js";
import type { StoredState } from "../../src/state/types.js";
import { buildSettingsStore } from "./ws-harness.js";

/** In-memory conversation modes backed by an empty store and mutable settings. */
export function buildConversationModes(defaults: Partial<AppSettings> = {}) {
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
  const settings = buildSettingsStore({ ...DEFAULT_SETTINGS, ...defaults });
  const modes = createConversationModes({
    conversationStore,
    settingsStore: settings,
    defaultAssistant: "builder",
    onChanged: () => {},
  });
  return { modes, conversationStore, settings };
}
