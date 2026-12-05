import { isAcpAgentName } from "../constants/acp-agents.js";
import type {
  AppSettings,
  ChatMode,
  DefaultModes,
  GenerationMode,
  TurnSettings,
} from "../state/settings-types.js";
import type { AssistantMode } from "../state/assistant-mode.js";
import { type ProviderName, providerTier } from "../state/types.js";

export interface ConversationModeState {
  mode: ChatMode;
  generationMode: GenerationMode;
  assistant: AssistantMode;
}

/** Which of the default modes a provider starts its conversations in. */
export function defaultModeKeyOf(provider: ProviderName): keyof DefaultModes {
  return isAcpAgentName(provider) ? "acp" : provider;
}

/** The approval mode a new conversation of the selected provider starts in. */
export function defaultModeOf(settings: AppSettings): ChatMode {
  return settings.defaultModes[defaultModeKeyOf(settings.provider)];
}

/**
 * The modes a provider runs a conversation under. A provider of the second
 * tier writes files itself, so the chat can neither keep it to the Builder nor
 * hold it to a plan: Plan runs as Ask first and Safe as Code, the way Safe
 * already falls back to Code when the Builder is absent. What the
 * conversation chose is kept, so the choice is back when the provider is.
 */
export function effectiveModes(
  provider: ProviderName,
  chosen: ConversationModeState,
): ConversationModeState {
  if (providerTier(provider) === "native") return chosen;
  return {
    ...chosen,
    mode: chosen.mode === "plan" ? "normal" : chosen.mode,
    generationMode:
      chosen.generationMode === "safe" ? "vibe" : chosen.generationMode,
  };
}

/**
 * The settings a conversation's turns run under: the global ones (provider,
 * thinking, skills) with the conversation's own mode and scope, made
 * effective for the selected provider. Every consumer of the mode reads it
 * through here: the Claude permission mode, the Codex policy and the ACP
 * permission handler.
 */
export function conversationSettings(
  settings: AppSettings,
  chosen: ConversationModeState,
): TurnSettings {
  const { mode, generationMode } = effectiveModes(settings.provider, chosen);
  return { ...settings, mode, generationMode };
}
