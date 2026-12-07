import type {
  EffortLevel,
  PermissionMode,
  ThinkingConfig,
} from "@anthropic-ai/claude-agent-sdk";
import { agentEnvironment } from "../../agent/project-secrets.js";
import { CLAUDE_MCP_TOOL_TIMEOUT_ENV_VAR } from "../../constants/claude.js";
import { MCP_TOOL_TIMEOUT_MS } from "../../constants/mcp.js";
import {
  CLAUDE_CONFIG_DIR_ENV_VAR,
  CLAUDE_CREDENTIAL_ENV_VARS,
  CLAUDE_OAUTH_TOKEN_ENV_VAR,
} from "../../constants/onboarding.js";
import type { MemberAiCredential } from "../../protocol/messages.js";
import type {
  AppSettings,
  ChatMode,
  ThinkingLevel,
  TurnSettings,
} from "../../state/settings-types.js";
import { readSavedClaudeToken, type SavedClaudeToken } from "./credentials.js";

/**
 * Neutral chat modes rendered in the SDK's own vocabulary, the mirror of what
 * providers/codex/config.ts does for the app-server.
 */
const PERMISSION_MODE_BY_MODE: Record<ChatMode, PermissionMode> = {
  normal: "default",
  auto: "auto",
  acceptEdits: "acceptEdits",
  plan: "plan",
};

/**
 * The SDK permission mode these settings put a session in. Never
 * `bypassPermissions`, in which the CLI approves every tool call itself and
 * never asks `canUseTool`.
 *
 * `auto` is asked for, not granted: the CLI alone knows whether this model,
 * account, its settings and its own circuit breaker allow Auto review, and it
 * refuses by staying in `default`.
 */
export function resolvePermissionMode(settings: TurnSettings): PermissionMode {
  return PERMISSION_MODE_BY_MODE[settings.mode];
}

/** The levels a thinking setting maps to; `max` is model-specific and never sent. */
export type ClaudeEffort = Exclude<EffortLevel, "max">;

/**
 * The CLI's reasoning effort for a thinking level, the mirror of Codex's
 * mapping. `off` has no effort: thinking is disabled outright.
 */
export const CLAUDE_EFFORT_BY_THINKING: Record<
  ThinkingLevel,
  ClaudeEffort | undefined
> = {
  off: undefined,
  low: "low",
  medium: "medium",
  high: "high",
};

/**
 * The SDK options that pick the model and its reasoning depth. Adaptive
 * thinking lets the model size its own budget; effort steers it. `off`
 * disables thinking and sends no effort.
 */
export function resolveModelOptions(settings: AppSettings) {
  const model = settings.claudeModel;
  const effort = CLAUDE_EFFORT_BY_THINKING[settings.thinking];
  if (effort === undefined) {
    return { model, thinking: { type: "disabled" } satisfies ThinkingConfig };
  }
  return {
    model,
    thinking: { type: "adaptive" } satisfies ThinkingConfig,
    effort,
  };
}

export type ClaudeProcessEnv = Record<string, string | undefined>;

type ClaudeEnv = ClaudeProcessEnv &
  Record<typeof CLAUDE_MCP_TOOL_TIMEOUT_ENV_VAR, string>;

/** Whether the environment holds any of the variables that carry a Claude credential. */
export function hasClaudeEnvCredential(env: ClaudeProcessEnv): boolean {
  return Object.entries(env).some(
    ([name, value]) =>
      value !== undefined &&
      value !== "" &&
      CLAUDE_CREDENTIAL_ENV_VARS.some((credential) => credential === name),
  );
}

/** The variable an API key is handed to the CLI through. */
const CLAUDE_API_KEY_ENV_VAR = CLAUDE_CREDENTIAL_ENV_VARS[1];

/**
 * Every variable through which the machine could still reach the CLI's login:
 * a credential, a base URL or model override, a cloud provider switch, the
 * saved-token mechanism's own variable, and the directory the CLI keeps its
 * login in.
 */
const MACHINE_CLAUDE_ENV_PATTERN =
  /^(ANTHROPIC_|CLAUDE_CODE_OAUTH|CLAUDE_CODE_USE_|CLAUDE_CONFIG_DIR$)/;

/** The member credential a Claude session runs on, and where its CLI keeps its state. */
export interface MemberClaudeEnv {
  credential: Extract<MemberAiCredential, { provider: "claude" }>;
  /** An empty directory of the member's conversation: no login file is in it. */
  configDir: string;
}

/**
 * The environment of a member's session: the member's own token or key and
 * nothing of the machine's. The CLI's own login is reached through the
 * credential variables, the saved token and the config directory; all three are
 * replaced here.
 */
function memberClaudeEnv(env: ClaudeEnv, member: MemberClaudeEnv): ClaudeEnv {
  const kept = Object.fromEntries(
    Object.entries(env).filter(
      ([name]) => !MACHINE_CLAUDE_ENV_PATTERN.test(name),
    ),
  );
  const credentialVar =
    member.credential.kind === "oauth-token"
      ? CLAUDE_OAUTH_TOKEN_ENV_VAR
      : CLAUDE_API_KEY_ENV_VAR;
  return {
    ...kept,
    [CLAUDE_MCP_TOOL_TIMEOUT_ENV_VAR]: String(MCP_TOOL_TIMEOUT_MS),
    [credentialVar]: member.credential.secret,
    [CLAUDE_CONFIG_DIR_ENV_VAR]: member.configDir,
  };
}

/**
 * The CLI's environment: the sidecar's own (the SDK replaces it rather than
 * merging) minus the variables the project's secret files assign, with an MCP
 * tool timeout that outlasts every wait on the user. The token saved from the
 * onboarding popup is added as `CLAUDE_CODE_OAUTH_TOKEN` only when that
 * environment holds no Claude credential of its own.
 *
 * With `member`, the session runs on the member's credential alone: every
 * credential, override and login variable of the inherited environment is
 * dropped, the saved token is never read, and the CLI keeps its state in the
 * member's own directory.
 */
export function buildClaudeEnv(
  baseEnv: ClaudeProcessEnv,
  hostProjectRoot: string,
  readSavedToken: () => SavedClaudeToken | undefined = readSavedClaudeToken,
  member?: MemberClaudeEnv,
): ClaudeEnv {
  const env: ClaudeEnv = {
    ...agentEnvironment(baseEnv, hostProjectRoot),
    [CLAUDE_MCP_TOOL_TIMEOUT_ENV_VAR]: String(MCP_TOOL_TIMEOUT_MS),
  };
  if (member !== undefined) return memberClaudeEnv(env, member);
  if (!hasClaudeEnvCredential(env)) {
    const saved = readSavedToken();
    if (saved !== undefined) env[CLAUDE_OAUTH_TOKEN_ENV_VAR] = saved.token;
  }
  return env;
}
