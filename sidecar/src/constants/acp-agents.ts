import type { JsonValue } from "../protocol/json.js";

/**
 * The agents the sidecar drives over the Agent Client Protocol, from a curated
 * list. A fourth agent is one entry here and one row of the tests that read
 * this table; nothing else names an agent.
 */
export const ACP_AGENT_NAMES = ["gemini", "copilot", "opencode"] as const;
export type AcpAgentName = (typeof ACP_AGENT_NAMES)[number];

/** A JSON object, as an agent's settings or an environment variable hold one. */
export type AcpSettingsObject = Record<string, JsonValue>;

/**
 * How an agent's own skill folders go off while Machine-local skills is off.
 *
 * - `settings-home`: the agent starts on a folder the sidecar keeps, which
 *   links every entry of the owner's folder except `settings.json`, keeps the
 *   sessions the agent already has there, and holds the owner's
 *   `settings.json` with `settings` merged over it.
 * - `json-env`: the agent reads a JSON object from a variable, and `value` is
 *   merged over the owner's.
 */
export type AcpLocalSkillsSwitch =
  | {
      kind: "settings-home";
      /** The variable that moves the agent's folder. */
      variable: string;
      /** The agent's folder under the home, which is the owner's folder when the variable is unset. */
      folder: string;
      /** Set when the variable names a home that holds `folder`, absent when it names the folder itself. */
      isHome: boolean;
      settings: AcpSettingsObject;
      /** The entries that hold the agent's sessions: one the agent made itself stays in place of a link. */
      sessionEntries: readonly string[];
      /** The key of `settings` that also takes the filesystem roots the agent could read a skill folder from. */
      rootsKey?: string;
    }
  | { kind: "json-env"; variable: string; value: AcpSettingsObject };

/**
 * Where a permission request's `_meta` names the server and the tool of the MCP
 * call it is about: Gemini CLI's own key, filled from its configuration.
 */
export const MCP_CALL_META_KEY = "gemini-cli";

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
  /**
   * Whether the title of an MCP call names its server and tool, which is how
   * the chat knows its own tools, and runs them without asking. Copilot shows
   * the title the server chose for its tool, and Gemini CLI's titles name no
   * server: it names both in `_meta` (see `MCP_CALL_META_KEY`).
   */
  hasToolNameInTitle: boolean;
  /**
   * Whether the agent hides every tool named `ask_user`, an MCP server's
   * included, as Gemini CLI does in an ACP session.
   */
  hidesAskUser: boolean;
  /** Set in the agent's environment, over the sidecar's own. */
  env?: Readonly<Record<string, string>>;
  /** What turns the agent's own skill folders off while Machine-local skills is off. */
  localSkillsOff: AcpLocalSkillsSwitch;
}

export const ACP_AGENTS: Record<AcpAgentName, AcpAgentConfig> = {
  gemini: {
    label: "Gemini CLI",
    command: "gemini",
    args: ["--acp"],
    npmPackage: "@google/gemini-cli",
    signInCommand: "gemini",
    hasToolNameInTitle: false,
    hidesAskUser: true,
    localSkillsOff: {
      kind: "settings-home",
      variable: "GEMINI_CLI_HOME",
      folder: ".gemini",
      isHome: true,
      settings: { skills: { enabled: false } },
      sessionEntries: ["history", "tmp"],
    },
  },
  copilot: {
    label: "GitHub Copilot CLI",
    command: "copilot",
    args: ["--acp"],
    npmPackage: "@github/copilot",
    signInCommand: "copilot login",
    hasToolNameInTitle: false,
    hidesAskUser: false,
    localSkillsOff: {
      kind: "settings-home",
      variable: "COPILOT_HOME",
      folder: ".copilot",
      isHome: false,
      settings: {},
      sessionEntries: ["session-state", "session-store.db"],
      rootsKey: "ignoredSkillsLocations",
    },
  },
  opencode: {
    label: "OpenCode",
    command: "opencode",
    args: ["acp"],
    npmPackage: "opencode-ai",
    signInCommand: "opencode auth login",
    hasToolNameInTitle: true,
    hidesAskUser: false,
    /**
     * OpenCode would read `~/.claude/skills` and `~/.agents/skills` on its
     * own, whether or not the owner allows local skills; the sidecar serves
     * the skills of the session through `load_skill` instead.
     */
    env: { OPENCODE_DISABLE_EXTERNAL_SKILLS: "1" },
    localSkillsOff: {
      kind: "json-env",
      variable: "OPENCODE_PERMISSION",
      value: { skill: "deny" },
    },
  },
};

/** Whether the name is one of the ACP agents, as opposed to a provider with a native driver. */
export function isAcpAgentName(name: string): name is AcpAgentName {
  return ACP_AGENT_NAMES.some((agent) => agent === name);
}
