import path from "node:path";
import { effectiveGenerationMode } from "../../builder/capability.js";
import {
  CHATGPT_TOKEN_SECRET_ENV,
  CHATGPT_TOKEN_URL_ENV,
  CODEX_AUTH_COMMAND_TIMEOUT_MS,
  CODEX_AUTH_REFRESH_INTERVAL_MS,
} from "../../constants/chatgpt.js";
import {
  CODEX_ANALYST_DISABLED_FEATURES,
  CODEX_DENIAL_REMINDER_COUNT_TOKEN,
  CODEX_DENIAL_REMINDER_TEMPLATE,
  CODEX_DENIAL_REMINDER_THRESHOLD,
  CODEX_MCP_SERVER_ID,
  CODEX_MCP_TOKEN_ENV_VAR,
  CODEX_MODEL_PROVIDER_BASE_URL,
  CODEX_MODEL_PROVIDER_ID,
  CODEX_MODEL_PROVIDER_NAME,
  CODEX_MODEL_PROVIDER_WIRE_API,
  CODEX_SYSTEM_PROMPT_CONTEXT_KEY,
} from "../../constants/codex.js";
import {
  DMS_MCP_HIDDEN_TOOL_NAMES,
  DMS_MCP_SERVER_KEY,
  MCP_TOOL_TIMEOUT_SEC,
} from "../../constants/mcp.js";
import { type DmsMcpAccess, dmsMcpLaunch } from "../../mcp/dms-server.js";
import { SAFE_MODE_DENIED_MESSAGE } from "../../constants/settings.js";
import { ANALYST_SYSTEM_PROMPT } from "../../prompts/analyst.js";
import type { AssistantMode } from "../../state/assistant-mode.js";
import type {
  AppSettings,
  ChatMode,
  TurnSettings,
} from "../../state/settings-types.js";
import { type CodexModelOption, resolveCodexEffort } from "./model-catalog.js";
import {
  buildPermissionProfileToml,
  CODEX_READ_ONLY_PROFILE,
  type CodexPermissionInput,
} from "./permission-profiles.js";
import type { CollaborationMode, ModeKind, v2 } from "./protocol/index.js";

/**
 * Every mode runs read-only + on-request rather than Codex's native
 * workspace-write "auto": in workspace-write an edit inside the roots asks for
 * nothing, so the sidecar would never see it, while every write under
 * read-only escalates. The escalation is where the sidecar answers, by the
 * chat mode (`ESCALATION_ANSWERS`), after the same checkpoint and secret-file
 * guard in every mode. Analyst too: under `never` Codex fails every MCP tool
 * call, its own included, instead of asking for consent; Analyst declines
 * every escalation.
 */
const CODEX_APPROVAL_POLICY: v2.AskForApproval = "on-request";

/**
 * What the thread starts with: the read-only profile and the on-request policy,
 * the same under every mode.
 */
export const CODEX_THREAD_POLICY = {
  approvalPolicy: CODEX_APPROVAL_POLICY,
  permissions: CODEX_READ_ONLY_PROFILE,
} satisfies Pick<v2.ThreadStartParams, "approvalPolicy" | "permissions">;

export type CodexTurnOverrides = Pick<
  v2.TurnStartParams,
  "approvalPolicy" | "permissions" | "collaborationMode"
>;

/** The models a session reads from its own app-server when it starts. */
export interface CodexModels {
  catalog: readonly CodexModelOption[];
  /** The model the thread started on, the one a turn names when none is chosen. */
  startingModel: string;
}

export function buildSystemPromptContext(
  prompt: string,
): NonNullable<v2.TurnStartParams["additionalContext"]> {
  return {
    [CODEX_SYSTEM_PROMPT_CONTEXT_KEY]: { kind: "application", value: prompt },
  };
}

/**
 * Codex's own mode for each chat mode. Plan mode is Codex's plan: it plans
 * and changes nothing, and the declined escalations stay as the guard behind
 * it. Every other mode is Codex's default, sent explicitly because a mode
 * stays in force on the thread until another replaces it.
 */
const COLLABORATION_MODE_BY_CHAT_MODE: Record<ChatMode, ModeKind> = {
  normal: "default",
  auto: "default",
  acceptEdits: "default",
  plan: "plan",
};

/**
 * The model a turn runs on: the chosen one, unless Codex's own catalog is
 * known and no longer lists it, as after a Codex update that retired it; then,
 * and when none is chosen, the model the thread started on. A model the
 * catalog does not list fails every turn, so the choice is not trusted over
 * a catalog that was read.
 */
function modelOf(settings: TurnSettings, models: CodexModels): string {
  const { codexModel } = settings;
  if (codexModel === null) return models.startingModel;
  const isKnown = models.catalog.some((entry) => entry.id === codexModel);
  return models.catalog.length === 0 || isKnown
    ? codexModel
    : models.startingModel;
}

/**
 * The collaboration mode a turn runs in, with the model and the effort the
 * settings choose: Codex lets it take precedence over the turn's own `model`
 * and `effort`, so those travel here and nowhere else.
 */
function buildCollaborationMode(
  settings: TurnSettings,
  models: CodexModels,
  profile: AssistantMode,
): CollaborationMode {
  const model = modelOf(settings, models);
  const option = models.catalog.find((entry) => entry.id === model);
  return {
    mode:
      profile === "analyst"
        ? "default"
        : COLLABORATION_MODE_BY_CHAT_MODE[settings.mode],
    settings: {
      model,
      reasoning_effort: resolveCodexEffort(option, settings.codexEffort),
      developer_instructions: null,
    },
  };
}

/** What an escalation the sandbox raised is answered with. */
export type EscalationAnswer = "ask" | "approve" | "decline";

export type EscalationKind = "fileChange" | "command";

/**
 * How each chat mode answers an escalation, as Claude Code's modes do:
 * - Ask first asks about every file change and every command.
 * - Accept edits and Auto approve a file change themselves, after the turn's
 *   checkpoint, and still ask about every command. Codex has no safety check
 *   of its own to run in Auto, so Auto edits as Accept edits does.
 * - Plan changes nothing: it declines both. Codex's own plan mode is sent as
 *   the turn's collaboration mode, and these declines are the guard behind it.
 */
const ESCALATION_ANSWERS: Record<
  EscalationKind,
  Record<ChatMode, EscalationAnswer>
> = {
  fileChange: {
    normal: "ask",
    acceptEdits: "approve",
    auto: "approve",
    plan: "decline",
  },
  command: {
    normal: "ask",
    acceptEdits: "ask",
    auto: "ask",
    plan: "decline",
  },
};

/**
 * The answer to an escalation under the turn's settings. Safe mode declines
 * every one, whatever the chat mode says: the Builder MCP tools write through
 * the host over HTTP, so they are outside the sandbox and keep working.
 * Analyst declines every one, whatever either mode says.
 */
export function escalationAnswer(
  kind: EscalationKind,
  settings: TurnSettings,
  profile: AssistantMode = "builder",
): EscalationAnswer {
  if (profile === "analyst" || isSafeMode(settings)) return "decline";
  return ESCALATION_ANSWERS[kind][settings.mode];
}

/**
 * Overrides sent with every `turn/start`. They persist for subsequent turns,
 * but resending them is what makes a live settings change take effect. The
 * chat mode is Builder's: an Analyst turn runs in Codex's default mode.
 */
export function buildTurnOverrides(
  settings: TurnSettings,
  models: CodexModels,
  profile: AssistantMode = "builder",
): CodexTurnOverrides {
  return {
    ...CODEX_THREAD_POLICY,
    collaborationMode: buildCollaborationMode(settings, models, profile),
  };
}

function tomlString(value: string): string {
  return JSON.stringify(value);
}

/**
 * A model provider endpoint on this machine. Only a loopback address can
 * replace the ChatGPT plan's, which is how a test points a real app-server at a
 * fake Responses endpoint.
 */
export type LoopbackModelProviderBaseUrl = `http://127.0.0.1:${number}/v1`;

export interface CodexConfigInput extends CodexPermissionInput {
  mcpUrl: string;
  /** Left out, the model provider is the ChatGPT plan's. */
  modelProviderBaseUrl?: LoopbackModelProviderBaseUrl;
  /** The access the DMS MCP starts with, the chat's when the app-server starts. */
  dmsAccess: DmsMcpAccess;
  /** The Node binary the auth command runs on: the sidecar's own. */
  nodePath: string;
  /** An Analyst home's model catalog (see analyst.ts); absent for Builder. */
  analystCatalogPath?: string;
}

function analystTopLevelKeys(catalogPath: string | undefined): string[] {
  if (catalogPath === undefined) return [];
  return [
    'web_search = "disabled"',
    `model_catalog_json = ${tomlString(catalogPath)}`,
  ];
}

function analystFeatures(catalogPath: string | undefined): string[] {
  if (catalogPath === undefined) return [];
  return [
    "[features]",
    ...CODEX_ANALYST_DISABLED_FEATURES.map((feature) => `${feature} = false`),
    "",
  ];
}

/**
 * Run by Codex whenever it needs a bearer token: asks the sidecar for the
 * current one and prints it. Inline, so it runs the same from `src` under the
 * tests as from `dist`; the URL and secret come from the app-server's
 * environment, so nothing secret is written into the file.
 */
const AUTH_COMMAND_SCRIPT = [
  `const response = await fetch(process.env.${CHATGPT_TOKEN_URL_ENV}, {`,
  `  headers: { authorization: "Bearer " + process.env.${CHATGPT_TOKEN_SECRET_ENV} },`,
  "});",
  "const body = await response.text();",
  "if (!response.ok) { process.stderr.write(body); process.exit(1); }",
  "process.stdout.write(body);",
].join("\n");

function tomlArray(values: readonly string[]): string {
  return `[${values.map(tomlString).join(", ")}]`;
}

function buildDmsMcpServerToml(
  hostProjectRoot: string,
  access: DmsMcpAccess,
): string[] {
  const launch = dmsMcpLaunch(hostProjectRoot, access);
  return [
    `[mcp_servers.${DMS_MCP_SERVER_KEY}]`,
    `command = ${tomlString(launch.command)}`,
    `args = ${tomlArray(launch.args)}`,
    `tool_timeout_sec = ${MCP_TOOL_TIMEOUT_SEC}`,
    `disabled_tools = ${tomlArray(DMS_MCP_HIDDEN_TOOL_NAMES)}`,
  ];
}

function builderDmsMcpServerToml(input: CodexConfigInput): string[] {
  if (input.analystCatalogPath !== undefined) return [];
  return [...buildDmsMcpServerToml(input.hostProjectRoot, input.dmsAccess), ""];
}

/**
 * `config.toml` for the isolated CODEX_HOME. The MCP server has to be declared
 * at process level: placed in `thread/start.config` it is silently ignored.
 * The bearer token travels through an environment variable, never the file,
 * which is world-readable within the user's account.
 *
 * The model provider is the user's ChatGPT plan. Codex runs the auth command
 * for a token at most every CODEX_AUTH_REFRESH_INTERVAL_MS and again after a
 * 401, so a token refreshed by the sidecar reaches a running app-server without
 * restarting it, even in the middle of a turn.
 *
 * Top-level keys come first: in TOML every key after a table header belongs to
 * that table, and --strict-config rejects the misplacement outright.
 * `tool_timeout_sec` is raised on both MCP servers because Codex abandons a tool
 * call after 60 s by default, while ask_user waits on the user and a builder
 * mapping runs for much longer.
 *
 * The `untrusted` project entry keeps the host project's `.codex` layers out of
 * the session, and with them its own AGENTS.md, so the project's instructions
 * reach Codex as the home's AGENTS.md, which the process copies there.
 *
 * An Analyst home also switches off web search and every feature that adds a
 * built-in tool, reads its models from the Analyst catalog, and declares no
 * DMS MCP server, so the model is offered no tool but the chat MCP server's.
 */
export function buildConfigToml(input: CodexConfigInput): string {
  return [
    `model_provider = ${tomlString(CODEX_MODEL_PROVIDER_ID)}`,
    `default_permissions = ${tomlString(CODEX_READ_ONLY_PROFILE)}`,
    ...analystTopLevelKeys(input.analystCatalogPath),
    "",
    ...analystFeatures(input.analystCatalogPath),
    `[model_providers.${CODEX_MODEL_PROVIDER_ID}]`,
    `name = ${tomlString(CODEX_MODEL_PROVIDER_NAME)}`,
    `base_url = ${tomlString(input.modelProviderBaseUrl ?? CODEX_MODEL_PROVIDER_BASE_URL)}`,
    `wire_api = ${tomlString(CODEX_MODEL_PROVIDER_WIRE_API)}`,
    "requires_openai_auth = false",
    "supports_websockets = false",
    "",
    `[model_providers.${CODEX_MODEL_PROVIDER_ID}.auth]`,
    `command = ${tomlString(input.nodePath)}`,
    `args = ${tomlArray(["--input-type=module", "-e", AUTH_COMMAND_SCRIPT])}`,
    `timeout_ms = ${CODEX_AUTH_COMMAND_TIMEOUT_MS}`,
    `refresh_interval_ms = ${CODEX_AUTH_REFRESH_INTERVAL_MS}`,
    "",
    `[mcp_servers.${CODEX_MCP_SERVER_ID}]`,
    `url = ${tomlString(input.mcpUrl)}`,
    `bearer_token_env_var = ${tomlString(CODEX_MCP_TOKEN_ENV_VAR)}`,
    `tool_timeout_sec = ${MCP_TOOL_TIMEOUT_SEC}`,
    "",
    ...builderDmsMcpServerToml(input),
    `[projects.${tomlString(path.resolve(input.hostProjectRoot))}]`,
    'trust_level = "untrusted"',
    "",
    ...buildPermissionProfileToml(input),
  ].join("\n");
}

/** The `config/batchWrite` params that give the DMS MCP of `config.toml` another access. */
export function buildDmsAccessEdit(
  hostProjectRoot: string,
  access: DmsMcpAccess,
): v2.ConfigBatchWriteParams {
  return {
    edits: [
      {
        keyPath: `mcp_servers.${DMS_MCP_SERVER_KEY}.args`,
        mergeStrategy: "replace",
        value: dmsMcpLaunch(hostProjectRoot, access).args,
      },
    ],
  };
}

/**
 * Whether a turn runs in safe mode: requested, and the Builder is present.
 * Safe mode without the Builder has no write route at all, so it degrades to
 * vibe rather than declining everything, as on the Claude path.
 */
export function isSafeMode(settings: AppSettings): boolean {
  return effectiveGenerationMode(settings.generationMode) === "safe";
}

/**
 * Per-thread developer instructions, set once when the thread starts.
 *
 * A Codex decline carries no message: the protocol has no field for one, so the
 * model sees a refusal with no reason. What the Claude path says at the moment
 * of refusal has to be said up front here instead.
 */
export function buildDeveloperInstructions(
  settings: AppSettings,
): string | undefined {
  return isSafeMode(settings) ? SAFE_MODE_DENIED_MESSAGE : undefined;
}

/**
 * The instructions `thread/start` carries. Analyst replaces Codex's own coding
 * instructions with its prompt; Builder keeps them and adds its developer
 * instructions.
 */
export function buildThreadInstructions(
  settings: AppSettings,
  profile: AssistantMode = "builder",
): { baseInstructions: string } | { developerInstructions?: string } {
  if (profile === "analyst") return { baseInstructions: ANALYST_SYSTEM_PROMPT };
  const developerInstructions = buildDeveloperInstructions(settings);
  return developerInstructions === undefined ? {} : { developerInstructions };
}

/**
 * The louder reminder, once the agent has been refused repeatedly: a declined
 * patch is immediately retried as a shell command, so a refusal loop is real.
 *
 * It rides on the turn text rather than the developer instructions, which only
 * `thread/start` accepts — restarting the thread to re-say this would throw the
 * conversation's context away to deliver it.
 */
export function buildDenialReminder(
  settings: AppSettings,
  consecutiveDenials: number,
): string | undefined {
  if (!isSafeMode(settings)) return undefined;
  if (consecutiveDenials < CODEX_DENIAL_REMINDER_THRESHOLD) return undefined;
  return CODEX_DENIAL_REMINDER_TEMPLATE.replace(
    CODEX_DENIAL_REMINDER_COUNT_TOKEN,
    String(consecutiveDenials),
  );
}
