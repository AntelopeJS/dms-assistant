import type { ProviderName } from "./types.js";

/**
 * The approval modes a conversation can be in, on every provider:
 * - `normal` (Ask first): every command and every call that changes something
 *   asks.
 * - `auto` (Auto review): Claude Code's own safety check approves routine
 *   calls and blocks risky ones; every shell command and the always-ask set
 *   still ask. Codex has no such check, so there Auto applies file edits as
 *   `acceptEdits` does.
 * - `acceptEdits`: file edits run unasked; every command and the always-ask
 *   set still ask.
 * - `plan`: the agent proposes a plan and changes nothing.
 */
export const CHAT_MODES = ["normal", "auto", "acceptEdits", "plan"] as const;
export type ChatMode = (typeof CHAT_MODES)[number];

/**
 * The approval modes an ACP agent runs under. The agent edits files itself and
 * the chat cannot hold it to a plan, so Plan is not one of them.
 */
export const ACP_CHAT_MODES = [
  "normal",
  "auto",
  "acceptEdits",
] as const satisfies readonly ChatMode[];
export type AcpChatMode = (typeof ACP_CHAT_MODES)[number];

/**
 * The mode a new conversation starts in. Claude and Codex each have one, and
 * the ACP agents share the third: a mode chosen for one is chosen for all.
 */
export interface DefaultModes {
  claude: ChatMode;
  codex: ChatMode;
  acp: AcpChatMode;
}

export const THINKING_LEVELS = ["off", "low", "medium", "high"] as const;
export type ThinkingLevel = (typeof THINKING_LEVELS)[number];

/**
 * Safe = the agent acts only through the Builder (MCP) tools; raw file edits are
 * blocked. Vibe = full creative range (raw code). Safe requires the Builder to be
 * present; when it is absent the client keeps this on "vibe".
 */
export const GENERATION_MODES = ["safe", "vibe"] as const;
export type GenerationMode = (typeof GENERATION_MODES)[number];

export const REQUEST_TIMEOUT_MINUTES = [5, 15, 30] as const;
type RequestTimeoutMinutes = (typeof REQUEST_TIMEOUT_MINUTES)[number];

export const CHECKPOINT_RETENTION_DAYS = [7, 30, 90] as const;
type CheckpointRetentionDays = (typeof CHECKPOINT_RETENTION_DAYS)[number];

export interface AppSettings {
  /**
   * Which agent backend drives the conversations. The default is a starting
   * choice, not a safety net: a provider this install cannot drive fails the
   * turn with its reason rather than handing the conversation to another one.
   */
  provider: ProviderName;
  /** Default approval mode of new conversations; each one then keeps its own. */
  defaultModes: DefaultModes;
  /** Claude Code's reasoning effort. */
  thinking: ThinkingLevel;
  /**
   * The model Claude Code runs on. The CLI's own default is a smaller model,
   * so the sidecar always names one.
   */
  claudeModel: string;
  /**
   * The model Codex runs on, one of its own catalog. `null` leaves the choice
   * to Codex: the catalog's default.
   */
  codexModel: string | null;
  /**
   * The reasoning effort Codex runs at, one the chosen model accepts. `null`,
   * or an effort the model does not accept, means the model's default effort.
   * `thinking` is Claude Code's.
   */
  codexEffort: string | null;
  /** Default scope of new conversations; each one then keeps its own. */
  generationMode: GenerationMode;
  /**
   * Opt-in (default off): also load SKILL.md files from the machine-local
   * `~/.claude/skills` dir. Off keeps the agent reproducible across machines.
   */
  allowLocalSkills: boolean;
  /** Adding or removing a dependency asks in every mode. */
  alwaysAskDependencies: boolean;
  /** Removing or moving a Builder block asks in every mode. */
  alwaysAskBlockRemoval: boolean;
  requestTimeoutMinutes: RequestTimeoutMinutes;
  /** Raise a DMS toast when a request arrives while the panel is closed. */
  notifyRequests: boolean;
  checkpointRetentionDays: CheckpointRetentionDays;
}

/**
 * What one conversation's turns run under: the stored settings with the
 * conversation's own approval mode.
 */
export interface TurnSettings extends AppSettings {
  mode: ChatMode;
}
