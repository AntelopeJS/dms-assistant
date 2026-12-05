import type { NativeProviderName, ProviderName } from "../state/types.js";
import {
  ACP_AGENTS,
  type AcpAgentConfig,
  isAcpAgentName,
} from "./acp-agents.js";

/**
 * Reasons a provider is offered greyed out rather than selectable. Short enough
 * to sit under a select in both frontends, specific enough to act on.
 */
export const PROVIDER_UNAVAILABLE_REASONS = {
  CLAUDE_SDK_MISSING:
    "The Claude agent SDK is not installed alongside the sidecar.",
  CODEX_CLI_MISSING:
    "Install @openai/codex, at the version range dms-assistant declares, to enable this provider.",
  /**
   * Codex versions the app-server protocol by binary and ships about ten
   * releases a month, so the mismatch is the expected state after any upgrade.
   * Saying which version to pin back to is what makes it actionable.
   */
  CODEX_VERSION_MISMATCH:
    "The installed codex binary (%installed%) is older than, or on another major than, the protocol types the sidecar ships (%pinned%). Install @openai/codex@%pinned% or a later 0.x release.",
  CODEX_NOT_SIGNED_IN:
    "Sign in with ChatGPT in Assistant › Settings to run Codex on your ChatGPT plan.",
} as const;

/** The unavailability reasons a dashboard words itself, in its own language. */
export const PROVIDER_UNAVAILABLE_CODES = [
  "codex_not_signed_in",
  "acp_not_signed_in",
  "acp_cli_missing",
] as const;
export type ProviderUnavailableCode =
  (typeof PROVIDER_UNAVAILABLE_CODES)[number];

/** The reasons an ACP agent is greyed out, worded from its table entry. */
export const ACP_UNAVAILABLE_REASONS = {
  CLI_MISSING: ({ npmPackage, label }: AcpAgentConfig): string =>
    `Install ${npmPackage} to enable ${label}.`,
  NOT_SIGNED_IN: ({ signInCommand, label }: AcpAgentConfig): string =>
    `Run \`${signInCommand}\` in a terminal to sign in to ${label}, then check again.`,
};

export const NATIVE_PROVIDER_LABELS = {
  claude: "Anthropic (Claude)",
  codex: "OpenAI (Codex)",
} as const satisfies Record<NativeProviderName, string>;

/** The name a provider is shown under, as the person picks it in the settings. */
export function providerLabel(name: ProviderName): string {
  return isAcpAgentName(name)
    ? ACP_AGENTS[name].label
    : NATIVE_PROVIDER_LABELS[name];
}

/**
 * Raised when a turn asks for a provider this install cannot drive. The chosen
 * backend is never silently swapped for another one: someone who picked OpenAI
 * may have picked it precisely so their code does not go to Anthropic, and a
 * quiet fallback would betray that. The message carries the reason, so the chat
 * says what to do about it.
 */
export const PROVIDER_UNAVAILABLE_ERROR = "%label% cannot run:";
export const PROVIDER_LABEL_TOKEN = "%label%";
export const PROVIDER_INSTALLED_VERSION_TOKEN = "%installed%";
export const PROVIDER_PINNED_VERSION_TOKEN = "%pinned%";
export const PROVIDER_UNKNOWN_VERSION = "unknown";

export const PROVIDER_SWITCH_LOG = "[dms-assistant] agent provider switched:";
