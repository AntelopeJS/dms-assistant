/**
 * The agents the sidecar drives over the Agent Client Protocol, from a curated
 * list. A fourth agent is one entry here and one row of the tests that read
 * this table; nothing else names an agent.
 */
export const ACP_AGENT_NAMES = ["gemini", "copilot", "opencode"] as const;
export type AcpAgentName = (typeof ACP_AGENT_NAMES)[number];

export interface AcpAgentConfig {
  /** The product name, shown as it is in every language. */
  label: string;
  /** The executable's name. */
  command: string;
  /** What starts its ACP server on stdio. */
  args: readonly string[];
  /** Named in the install notice. */
  npmPackage: string;
  /** What the owner runs in a terminal to sign in. */
  signInCommand: string;
}

export const ACP_AGENTS: Record<AcpAgentName, AcpAgentConfig> = {
  gemini: {
    label: "Gemini CLI",
    command: "gemini",
    args: ["--acp"],
    npmPackage: "@google/gemini-cli",
    signInCommand: "gemini",
  },
  copilot: {
    label: "GitHub Copilot CLI",
    command: "copilot",
    args: ["--acp"],
    npmPackage: "@github/copilot",
    signInCommand: "copilot login",
  },
  opencode: {
    label: "OpenCode",
    command: "opencode",
    args: ["acp"],
    npmPackage: "opencode-ai",
    signInCommand: "opencode auth login",
  },
};

/** Whether the name is one of the ACP agents, as opposed to a provider with a native driver. */
export function isAcpAgentName(name: string): name is AcpAgentName {
  return ACP_AGENT_NAMES.some((agent) => agent === name);
}
