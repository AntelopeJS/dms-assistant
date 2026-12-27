import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type {
  GetSessionInfoOptions,
  HookCallback,
  McpServerConfig,
  Options,
  PermissionMode,
  Query,
  SDKMessage,
  SDKSessionInfo,
  SDKUserMessage,
} from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import {
  MOCK_ABORT_REASON,
  MOCK_DEFAULT_SCRIPT_RELATIVE,
  MOCK_INTERRUPTED_RESULT,
  MOCK_PRE_TOOL_USE_EVENT,
  MOCK_REFUSAL_SCRIPT_RELATIVE,
  MOCK_REFUSED_MODEL_ENV_VAR,
  MOCK_SCRIPT_ENV_VAR,
  MOCK_STREAM_DELAY_MS,
} from "./constants.js";
import {
  buildPermissionContext,
  initialPermissions,
  type ModelState,
  type PermissionInputs,
  type PermissionState,
  shouldEmitMessage,
  switchModel,
  switchPermissionMode,
  withLiveInit,
} from "./permissions.js";
import { appendTrace, traceOptions } from "./trace.js";

const here = dirname(fileURLToPath(import.meta.url));

interface MockQueryParams {
  prompt: string | AsyncIterable<SDKUserMessage>;
  options?: Options;
}

export interface MockQueryParamsWithScript extends MockQueryParams {
  scriptPath?: string;
}

function resolveScriptPath(explicit: string | undefined): string {
  if (explicit !== undefined && explicit.length > 0) return explicit;
  const fromEnv = process.env[MOCK_SCRIPT_ENV_VAR];
  if (fromEnv !== undefined && fromEnv.length > 0) return fromEnv;
  return resolve(here, MOCK_DEFAULT_SCRIPT_RELATIVE);
}

const ScriptSchema = z.array(z.custom<SDKMessage>());

async function loadScript(path: string): Promise<SDKMessage[]> {
  const raw = await readFile(path, "utf8");
  return ScriptSchema.parse(JSON.parse(raw));
}

function delay(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolveDelay, rejectDelay) => {
    if (signal?.aborted === true) {
      rejectDelay(new Error(MOCK_ABORT_REASON));
      return;
    }
    const timer = setTimeout(resolveDelay, ms);
    signal?.addEventListener("abort", () => {
      clearTimeout(timer);
      rejectDelay(new Error(MOCK_ABORT_REASON));
    });
  });
}

function unsupported(method: string): () => Promise<never> {
  return async () => {
    throw new Error(`mock-claude: ${method}() is not implemented`);
  };
}

interface BuildMockQueryArgs extends PermissionInputs {
  modelState: ModelState;
  prompt: string | AsyncIterable<SDKUserMessage>;
  scriptPath: string;
  mcpServers?: Record<string, McpServerConfig>;
  configDir?: string;
}

interface InterruptFlag {
  requested: boolean;
}

/** Set by `close()`: the CLI process is gone and the query yields nothing more. */
interface ClosedFlag {
  isClosed: boolean;
}

/**
 * The real SDK answers an interrupt by ending the turn with a result message,
 * which is what lets the session close the turn instead of hard-aborting it.
 */
function buildInterruptedResult(): SDKMessage {
  return {
    type: "result",
    subtype: "success",
    duration_ms: 0,
    duration_api_ms: 0,
    is_error: false,
    num_turns: 0,
    result: MOCK_INTERRUPTED_RESULT,
    stop_reason: null,
    total_cost_usd: 0,
    usage: {
      cache_creation: {
        ephemeral_1h_input_tokens: 0,
        ephemeral_5m_input_tokens: 0,
      },
      cache_creation_input_tokens: 0,
      cache_read_input_tokens: 0,
      inference_geo: "",
      input_tokens: 0,
      iterations: [],
      output_tokens: 0,
      server_tool_use: { web_fetch_requests: 0, web_search_requests: 0 },
      service_tier: "standard",
      speed: "standard",
    },
    modelUsage: {},
    permission_denials: [],
    uuid: randomUUID(),
    session_id: "",
  };
}

async function entriesFor(
  entries: SDKMessage[],
  modelState: ModelState,
): Promise<SDKMessage[]> {
  const refused = process.env[MOCK_REFUSED_MODEL_ENV_VAR];
  if (refused === undefined || modelState.model !== refused) return entries;
  return loadScript(resolve(here, MOCK_REFUSAL_SCRIPT_RELATIVE));
}

async function* replayOnce(
  scripted: SDKMessage[],
  args: BuildMockQueryArgs,
  interrupted: InterruptFlag,
): AsyncGenerator<SDKMessage, void> {
  const entries = await entriesFor(scripted, args.modelState);
  const permCtx = buildPermissionContext(args, entries);
  for (const entry of entries) {
    await delay(MOCK_STREAM_DELAY_MS, args.signal);
    if (interrupted.requested) {
      interrupted.requested = false;
      yield buildInterruptedResult();
      return;
    }
    const live = withLiveInit(entry, args.permissions, args.modelState);
    if (!(await shouldEmitMessage(live, permCtx))) continue;
    const sessionId = "session_id" in live ? live.session_id : undefined;
    if (sessionId !== undefined && sessionId !== "") {
      await saveSession(sessionId, args.configDir);
    }
    yield live;
  }
}

/**
 * Every session id the mock emitted and nobody deleted. It plays the CLI's
 * session files, which outlive a sidecar restart, so it lives in the module
 * and not in a query.
 */
const sessionsOnDisk = new Set<string>();

const MOCK_PROJECT_KEY = "mock-project";

/** The CLI saves a session under its own config directory: a file there when it is not the sidecar's. */
async function saveSession(
  sessionId: string,
  configDir: string | undefined,
): Promise<void> {
  if (configDir === undefined || configDir === process.env.CLAUDE_CONFIG_DIR) {
    sessionsOnDisk.add(sessionId);
    return;
  }
  const project = join(configDir, "projects", MOCK_PROJECT_KEY);
  await mkdir(project, { recursive: true });
  await writeFile(
    join(project, `${sessionId}.jsonl`),
    `${JSON.stringify({ type: "user" })}\n`,
  );
}

/** The SDK's `getSessionInfo` over the sessions the mock emitted: the sidecar's own, or those of the store it is given. */
export async function getSessionInfo(
  sessionId: string,
  options?: GetSessionInfoOptions,
): Promise<SDKSessionInfo | undefined> {
  const stored = await options?.sessionStore?.load({
    projectKey: MOCK_PROJECT_KEY,
    sessionId,
  });
  const isKnown =
    options?.sessionStore === undefined
      ? sessionsOnDisk.has(sessionId)
      : (stored ?? []).length > 0;
  if (!isKnown) return undefined;
  return { sessionId, summary: "mock session", lastModified: Date.now() };
}

/** The SDK's `deleteSession`: it throws for a session the disk does not hold. */
export async function deleteSession(sessionId: string): Promise<void> {
  appendTrace({ kind: "delete_session", sessionId });
  if (!sessionsOnDisk.delete(sessionId)) {
    throw new Error(`mock-claude: session ${sessionId} not found`);
  }
}

function isTextPrompt(prompt: MockQueryParams["prompt"]): prompt is string {
  return typeof prompt === "string";
}

/**
 * One replay per user turn, as the real SDK serves several turns from a single
 * query: the session stays alive between them, which is what a scenario about a
 * second turn needs.
 */
async function* createMessageStream(
  args: BuildMockQueryArgs,
  interrupted: InterruptFlag,
  closed: ClosedFlag,
): AsyncGenerator<SDKMessage, void> {
  const entries = await loadScript(args.scriptPath);
  if (isTextPrompt(args.prompt)) {
    yield* replayOnce(entries, args, interrupted);
    return;
  }
  for await (const turn of args.prompt) {
    if (closed.isClosed) return;
    appendTrace({ kind: "turn", messageId: turn.uuid });
    yield* replayOnce(entries, args, interrupted);
  }
}

function buildControlSurface(
  interrupted: InterruptFlag,
  closed: ClosedFlag,
  permissions: PermissionState,
  modelState: ModelState,
): Omit<Query, keyof AsyncGenerator<SDKMessage, void>> {
  return {
    interrupt: async () => {
      interrupted.requested = true;
      return undefined;
    },
    setPermissionMode: (mode: PermissionMode) =>
      switchPermissionMode(permissions, modelState, mode),
    setModel: async (model?: string) =>
      switchModel(permissions, modelState, model),
    setMaxThinkingTokens: unsupported("setMaxThinkingTokens"),
    applyFlagSettings: unsupported("applyFlagSettings"),
    initializationResult: unsupported("initializationResult"),
    supportedCommands: unsupported("supportedCommands"),
    supportedModels: unsupported("supportedModels"),
    supportedAgents: unsupported("supportedAgents"),
    mcpServerStatus: unsupported("mcpServerStatus"),
    getContextUsage: unsupported("getContextUsage"),
    readFile: unsupported("readFile"),
    reloadPlugins: unsupported("reloadPlugins"),
    accountInfo: unsupported("accountInfo"),
    rewindFiles: unsupported("rewindFiles"),
    seedReadState: unsupported("seedReadState"),
    reconnectMcpServer: unsupported("reconnectMcpServer"),
    toggleMcpServer: unsupported("toggleMcpServer"),
    setMcpServers: unsupported("setMcpServers"),
    streamInput: unsupported("streamInput"),
    stopTask: unsupported("stopTask"),
    backgroundTasks: unsupported("backgroundTasks"),
    readMcpResource: unsupported("readMcpResource"),
    reinitialize: unsupported("reinitialize"),
    reloadOutputStyles: unsupported("reloadOutputStyles"),
    reloadSkills: unsupported("reloadSkills"),
    setMcpPermissionModeOverride: unsupported("setMcpPermissionModeOverride"),
    updateSettings: unsupported("updateSettings"),
    usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET: unsupported(
      "usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET",
    ),
    close: () => {
      closed.isClosed = true;
      appendTrace({ kind: "close" });
    },
  };
}

function buildQuery(args: BuildMockQueryArgs): Query {
  const interrupted: InterruptFlag = { requested: false };
  const closed: ClosedFlag = { isClosed: false };
  const stream = createMessageStream(args, interrupted, closed);
  const control = buildControlSurface(
    interrupted,
    closed,
    args.permissions,
    args.modelState,
  );
  return Object.assign(stream, control);
}

function collectPreToolUseHooks(options: Options | undefined): HookCallback[] {
  const matchers = options?.hooks?.[MOCK_PRE_TOOL_USE_EVENT] ?? [];
  return matchers.flatMap((matcher) => matcher.hooks);
}

/** The SDK's `query`, replaying a script instead of calling the API. */
export function query(params: MockQueryParamsWithScript): Query {
  const opts = params.options;
  traceOptions(opts);
  return buildQuery({
    modelState: { model: opts?.model },
    prompt: params.prompt,
    scriptPath: resolveScriptPath(params.scriptPath),
    signal: opts?.abortController?.signal,
    canUseTool: opts?.canUseTool,
    preToolUseHooks: collectPreToolUseHooks(opts),
    permissions: initialPermissions(opts),
    mcpServers: opts?.mcpServers,
    configDir: opts?.env?.CLAUDE_CONFIG_DIR,
  });
}
