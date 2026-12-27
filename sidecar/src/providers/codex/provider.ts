import { z } from "zod";
import type {
  AgentProvider,
  AgentProviderOptions,
  ProviderSession,
  ProviderSessionContext,
  TurnInput,
} from "../../agent/provider.js";
import { isSafeMode } from "../../agent/approval-decisions.js";
import { buildProjectSystemPrompt } from "../../agent/system-prompt.js";
import type { RunnerEvent } from "../../agent/runner-events.js";
import { type AgentSession, createAgentSession } from "../../agent/session.js";
import { TURN_IDLE_TIMEOUT_MS } from "../../constants/agent.js";
import {
  CODEX_CONFIG_BATCH_WRITE_METHOD,
  CODEX_LOG_PREFIX,
  CODEX_MAX_LIVE_SESSIONS,
  CODEX_MCP_SERVER_RELOAD_METHOD,
  CODEX_MISSING_CLI_MESSAGE,
  CODEX_MODEL_LIST_FAILED_MESSAGE,
  CODEX_TERMINALS_CLEAN_METHOD,
  CODEX_TOKEN_USAGE_NOTIFICATION,
  CODEX_TURN_ABORTED_MESSAGE,
  CODEX_TURN_INTERRUPT_METHOD,
  CODEX_TURN_START_METHOD,
  CODEX_TURN_STARTED_NOTIFICATION,
  CODEX_VERSION_MISMATCH_MESSAGE,
  SAFE_MODE_SKILL_MISSING_MESSAGE,
} from "../../constants/codex.js";
import {
  CHATGPT_ACCESS_TOKEN_PATH,
  CHATGPT_MEMBER_QUERY_PARAM,
  CHATGPT_NOT_SIGNED_IN_MESSAGE,
} from "../../constants/chatgpt.js";
import { type DmsMcpAccess, dmsMcpAccessFor } from "../../mcp/dms-server.js";
import type { McpHttpRegistry } from "../../mcp/http-binding.js";
import type { AiMcpServerDeps } from "../../mcp/types.js";
import type { AssistantMode } from "../../state/assistant-mode.js";
import type { TurnSettings } from "../../state/settings-types.js";
import { createCodexAdapter } from "./adapter.js";
import { analystGuardFor, prepareAnalystLaunch } from "./analyst.js";
import { readAccountStatus } from "./chatgpt/credentials.js";
import { memberCodexTokens } from "./chatgpt/member-tokens.js";
import { buildCodexTurnInput } from "./attachments.js";
import type { JsonRpcHandlers, JsonRpcNotification } from "../json-rpc.js";
import {
  buildDenialReminder,
  buildDmsAccessEdit,
  buildSystemPromptContext,
  buildTurnOverrides,
  type CodexModels,
  type LoopbackModelProviderBaseUrl,
} from "./config.js";
import { HANDSHAKE, initializeCodexClient } from "./handshake.js";
import { createRunnerEventStream } from "../event-stream.js";
import { type CodexModelOption, listCodexModels } from "./model-catalog.js";
import { createCodexPermissionHandler } from "./permissions.js";
import { type CodexProcess, spawnCodexProcess } from "./process.js";
import type { v2 } from "./protocol/index.js";
import type { StopGraces } from "../stop.js";
import {
  describeVersionMismatch,
  isCodexInstallationUsable,
  resolveCodexInstallation,
} from "./resolve-binary.js";
import { configureSkills } from "./skill-setup.js";
import { openThread } from "./threads.js";

/** What the module hands down from the neutral ProviderRuntime. */
interface CodexRuntimeDeps {
  stateDir: string;
  mcpHttpRegistry: McpHttpRegistry;
  getMcpUrl: () => string;
  /** How long each stop step waits for an app-server to exit. */
  stopGraces?: StopGraces;
  /** Left out, every app-server runs on the ChatGPT plan. */
  modelProviderBaseUrl?: LoopbackModelProviderBaseUrl;
}

export interface CodexProviderOptions
  extends AgentProviderOptions, CodexRuntimeDeps {
  createMcpDeps: (conversationId: string) => AiMcpServerDeps;
}

interface LiveSettings {
  settings: TurnSettings;
}

const threadNotificationSchema = z.object({ threadId: z.string() });

const turnStartedSchema = z.object({ turn: z.object({ id: z.string() }) });

const tokenUsageUpdatedSchema = z.object({
  turnId: z.string(),
  tokenUsage: z.object({
    last: z.object({
      inputTokens: z.number(),
      cachedInputTokens: z.number().default(0),
      outputTokens: z.number(),
      totalTokens: z.number(),
    }),
  }),
});

interface CodexBackend {
  process: CodexProcess;
  threadId: string;
  turnId: string | null;
  live: LiveSettings;
  conversationId: string;
  hostProjectRoot: string;
  /** The access the app-server's DMS MCP runs with now. */
  dmsAccess: DmsMcpAccess;
  isSafeModeSkillIndexed: boolean;
  profile: AssistantMode | undefined;
  models: CodexModels;
  sentSystemPrompt: string | null;
  denials: () => number;
  resumeApprovals: () => void;
}

/** The session a guard ends, set once the session exists. */
interface SessionRef {
  current: AgentSession | null;
}

interface BackendRef {
  current: CodexBackend | null;
}

/**
 * Appended rather than prepended: a host-context block opens the turn when it
 * has one, and the reminder is about what the agent just tried, so it reads
 * last. Analyst turns get no reminder: the approval mode does not apply to
 * Analyst.
 */
function withDenialReminder(backend: CodexBackend, text: string): string {
  if (backend.profile === "analyst") return text;
  const reminder = buildDenialReminder(
    backend.live.settings,
    backend.denials(),
  );
  return reminder === undefined ? text : `${text}\n\n${reminder}`;
}

function assertSafeModeSkillAvailable(backend: CodexBackend): void {
  if (backend.profile === "analyst") return;
  if (backend.isSafeModeSkillIndexed) return;
  if (!isSafeMode(backend.live.settings)) return;
  throw new Error(SAFE_MODE_SKILL_MISSING_MESSAGE);
}

/**
 * Restarts the DMS MCP with the access the live settings give, when it runs
 * with another: the server is declared in the app-server's `config.toml`, so
 * the new arguments are written there and the thread's MCP servers reloaded,
 * which keeps the thread. A failure leaves the recorded access as it was and
 * fails the turn, so no turn runs on the wrong access. An Analyst home has no
 * DMS MCP.
 */
async function syncDmsAccess(backend: CodexBackend): Promise<void> {
  if (backend.profile === "analyst") return;
  const access = dmsMcpAccessFor(backend.live.settings);
  if (access === backend.dmsAccess) return;
  await backend.process.client.request(
    CODEX_CONFIG_BATCH_WRITE_METHOD,
    buildDmsAccessEdit(backend.hostProjectRoot, access),
    HANDSHAKE,
  );
  await backend.process.client.request(
    CODEX_MCP_SERVER_RELOAD_METHOD,
    null,
    HANDSHAKE,
  );
  backend.dmsAccess = access;
}

/**
 * Sends one turn. Approvals are resumed first: an interrupted turn left the
 * approval handler refusing everything, and a new turn is a new mandate.
 */
async function submitTurn(
  backend: CodexBackend,
  input: TurnInput,
): Promise<void> {
  backend.turnId = null;
  assertSafeModeSkillAvailable(backend);
  await syncDmsAccess(backend);
  backend.resumeApprovals();
  const overrides = buildTurnOverrides(
    backend.live.settings,
    backend.models,
    backend.profile,
  );
  const payload = await buildCodexTurnInput(
    withDenialReminder(backend, input.text),
    input.attachments,
    {
      hostProjectRoot: backend.hostProjectRoot,
      conversationId: backend.conversationId,
      canOpenFiles: backend.profile !== "analyst",
    },
  );
  const turn: v2.TurnStartParams = {
    threadId: backend.threadId,
    input: payload,
    ...overrides,
  };
  const systemPrompt = await systemPromptOf(backend);
  if (systemPrompt !== null && systemPrompt !== backend.sentSystemPrompt) {
    turn.additionalContext = buildSystemPromptContext(systemPrompt);
  }
  const started = await backend.process.client.request(
    CODEX_TURN_START_METHOD,
    turn,
  );
  backend.turnId = turnIdOf(started) ?? backend.turnId;
  backend.sentSystemPrompt = systemPrompt;
}

/**
 * The DMS system prompt of a Builder turn, sent when it changed since the last
 * one; null for Analyst, whose prompt is the thread's base instructions.
 */
function systemPromptOf(backend: CodexBackend): Promise<string | null> {
  if (backend.profile === "analyst") return Promise.resolve(null);
  return buildProjectSystemPrompt(backend.hostProjectRoot);
}

/**
 * Interrupts the running turn. It is a request, not a notification: sent as a
 * notification it is dropped and the turn runs to completion. The server also
 * rejects a call without turnId, so the id of the running turn is tracked from
 * the answer to turn/start and from turn/started. The request may fail because the turn finished on its own
 * between the stop and this call, which is ignored. A command the user approved
 * outlives the turn that ran it, so the thread's commands are ended after it.
 */
function interruptTurn(backend: CodexBackend): void {
  if (backend.turnId === null) return;
  const { client } = backend.process;
  const { threadId, turnId } = backend;
  void client
    .request(CODEX_TURN_INTERRUPT_METHOD, { threadId, turnId })
    .then(() => client.request(CODEX_TERMINALS_CLEAN_METHOD, { threadId }))
    .catch(() => {});
}

/**
 * Whether a notification is about the thread of a sub-agent, which the
 * app-server reports on the connection of the conversation that started it.
 */
function isFromSubAgent(
  backendRef: BackendRef,
  notification: JsonRpcNotification,
): boolean {
  if (backendRef.current === null) return false;
  const params = threadNotificationSchema.safeParse(notification.params);
  return params.success && params.data.threadId !== backendRef.current.threadId;
}

/** The turn that a `turn/start` answer or a `turn/started` notification names. */
function turnIdOf(message: unknown): string | undefined {
  return turnStartedSchema.safeParse(message).data?.turn.id;
}

function trackTurnId(
  backendRef: BackendRef,
  notification: JsonRpcNotification,
): void {
  if (notification.method !== CODEX_TURN_STARTED_NOTIFICATION) return;
  const turnId = turnIdOf(notification.params);
  if (turnId === undefined || backendRef.current === null) return;
  backendRef.current.turnId = turnId;
}

function announceToolCall(ctx: ProviderSessionContext, event: RunnerEvent) {
  if (event.type !== "tool_use" || event.item.type !== "mcp_tool") return;
  ctx.onToolAnnounced?.(event.callId, event.item);
}

/**
 * `last` rather than `total`: the connection layer accumulates, and the thread
 * total would be counted again on every notification. A resumed thread repeats
 * the usage of its last turn, which was counted when that turn ran: only the
 * running turn and its sub-agents count.
 */
function reportTokenUsage(
  ctx: ProviderSessionContext,
  notification: JsonRpcNotification,
  runningTurnId: string | null | undefined,
  isSubAgent: boolean,
): void {
  if (notification.method !== CODEX_TOKEN_USAGE_NOTIFICATION) return;
  if (ctx.onTokenUsage === undefined) return;
  const params = tokenUsageUpdatedSchema.safeParse(notification.params);
  if (!params.success) return;
  if (!isSubAgent && params.data.turnId !== runningTurnId) return;
  const last = params.data.tokenUsage.last;
  ctx.onTokenUsage({
    inputTokens: last.inputTokens,
    outputTokens: last.outputTokens,
    totalTokens: last.totalTokens,
    cacheReadTokens: last.cachedInputTokens,
  });
}

/**
 * Same idle window as the Claude path, and the same meaning: the turn is cut
 * only after this long with no event at all, never as a cap on its duration.
 */
function resolveTimeoutMs(options: CodexProviderOptions): number {
  return options.timeoutMs ?? TURN_IDLE_TIMEOUT_MS;
}

function assertUsableInstallation() {
  const installation = resolveCodexInstallation();
  if (installation === undefined) {
    throw new Error(CODEX_MISSING_CLI_MESSAGE);
  }
  if (!isCodexInstallationUsable(installation)) {
    throw new Error(
      `${CODEX_VERSION_MISMATCH_MESSAGE} ${describeVersionMismatch(installation)}`,
    );
  }
  return installation;
}

interface HandshakeOutcome {
  threadId: string;
  isSafeModeSkillIndexed: boolean;
  models: CodexModels;
}

interface OpenedCodexProcess extends HandshakeOutcome {
  codexProcess: CodexProcess;
}

/**
 * The catalog is what the settings page offers and a turn resolves its effort
 * against: a failed read leaves it empty and the chat runs on Codex's own
 * choices, rather than failing a conversation over a picker.
 */
async function readModelCatalog(
  process: CodexProcess,
): Promise<CodexModelOption[]> {
  try {
    return await listCodexModels(process.client);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    console.warn(
      `${CODEX_LOG_PREFIX} ${CODEX_MODEL_LIST_FAILED_MESSAGE} ${reason}`,
    );
    return [];
  }
}

async function handshake(
  codexProcess: CodexProcess,
  options: CodexProviderOptions,
  ctx: ProviderSessionContext,
): Promise<HandshakeOutcome> {
  await initializeCodexClient(codexProcess.client);
  const isSafeModeSkillIndexed = await configureSkills(
    codexProcess,
    options,
    ctx.settings,
  );
  const catalog = await readModelCatalog(codexProcess);
  const { threadId, startingModel } = await openThread(
    codexProcess,
    ctx,
    options.profile,
    catalog,
  );
  return {
    threadId,
    isSafeModeSkillIndexed,
    models: { catalog, startingModel },
  };
}

/**
 * The token route address of a member's conversation, which answers with the
 * member's own token; undefined when the turn runs on the machine's account.
 *
 * @throws Error when the member's token was not registered or the credential is not Codex's
 */
function accessTokenUrlFor(
  options: CodexProviderOptions,
  ctx: ProviderSessionContext,
): string | undefined {
  if (ctx.memberCredential === undefined) return undefined;
  const id = memberCodexTokens.idOf(ctx.conversationId);
  if (ctx.memberCredential.provider !== "codex" || id === undefined) {
    throw new Error("The member has no Codex credential for this session.");
  }
  const url = new URL(CHATGPT_ACCESS_TOKEN_PATH, options.getMcpUrl());
  url.searchParams.set(CHATGPT_MEMBER_QUERY_PARAM, id);
  return url.toString();
}

/**
 * Registers the conversation's MCP binding, spawns its app-server and opens its
 * thread. Whatever was acquired is released before a failure is rethrown: the
 * app-server, its home, its pid record and the MCP binding. The access token
 * URL is served by the same loopback server as the MCP endpoint.
 */
async function openCodexProcess(
  options: CodexProviderOptions,
  ctx: ProviderSessionContext,
  handlers: JsonRpcHandlers,
): Promise<OpenedCodexProcess> {
  const installation = assertUsableInstallation();
  const accessTokenUrl = accessTokenUrlFor(options, ctx);
  if (accessTokenUrl === undefined && !readAccountStatus().isSignedIn) {
    throw new Error(CHATGPT_NOT_SIGNED_IN_MESSAGE);
  }
  const analyst = await prepareAnalystLaunch(
    options.profile,
    options.stateDir,
    installation,
  );
  const mcpToken = await options.mcpHttpRegistry.register(
    options.createMcpDeps(ctx.conversationId),
    analyst.definitions,
    analyst.servesDataTools,
  );
  let codexProcess: CodexProcess | undefined;
  try {
    codexProcess = await spawnCodexProcess({
      conversationId: ctx.conversationId,
      stateDir: options.stateDir,
      installation,
      mcpUrl: options.getMcpUrl(),
      mcpToken,
      hostProjectRoot: ctx.hostProjectRoot,
      moduleRoots: options.moduleRoots ?? [],
      dmsAccess: dmsMcpAccessFor(ctx.settings),
      accessTokenUrl:
        accessTokenUrl ??
        new URL(CHATGPT_ACCESS_TOKEN_PATH, options.getMcpUrl()).toString(),
      handlers,
      stopGraces: options.stopGraces,
      analystCatalogPath: analyst.analystCatalogPath,
      modelProviderBaseUrl: options.modelProviderBaseUrl,
    });
    const outcome = await handshake(codexProcess, options, ctx);
    return { codexProcess, ...outcome };
  } catch (error) {
    await codexProcess?.dispose();
    await options.mcpHttpRegistry
      .release(ctx.conversationId)
      .catch(() => undefined);
    throw error;
  }
}

/**
 * Opens the process and builds the session around it. Nothing else listens to
 * the abort signal on the Codex path: the app-server keeps streaming
 * regardless, so failing the event stream is what turns an abort (the idle
 * timeout, or the fallback behind an ignored interrupt) into a terminal error
 * instead of a turn that never ends.
 */
async function createProviderSession(
  options: CodexProviderOptions,
  ctx: ProviderSessionContext,
  live: Map<string, AgentSession>,
): Promise<ProviderSession> {
  const stream = createRunnerEventStream();
  const adapter = createCodexAdapter();
  const backendRef: BackendRef = { current: null };
  const permissions = createCodexPermissionHandler({
    conversationId: ctx.conversationId,
    permissionBus: ctx.permissionBus,
    requestQuestion: ctx.requestQuestion,
    getSettings: () => backendRef.current?.live.settings ?? ctx.settings,
    getChanges: (itemId) => adapter.getChanges(itemId),
    hostProjectRoot: ctx.hostProjectRoot,
    moduleRoots: options.moduleRoots ?? [],
    getPendingMcpCalls: () => adapter.pendingMcpCalls(),
    onToolDecision: ctx.onToolDecision,
    beforeMutation: ctx.beforeMutation,
    beforeLiveRead: ctx.beforeLiveRead,
    isHeldCall: ctx.isHeldCall,
    isMemberConfirmed: ctx.isMemberConfirmed,
    profile: options.profile,
  });
  const sessionRef: SessionRef = { current: null };
  const guard = analystGuardFor(options.profile, (reason) => {
    permissions.cancelPending();
    void sessionRef.current?.dispose(reason);
  });

  const { codexProcess, threadId, isSafeModeSkillIndexed, models } =
    await openCodexProcess(options, ctx, {
      onNotification: (notification) => {
        const isSubAgent = isFromSubAgent(backendRef, notification);
        if (!isSubAgent) trackTurnId(backendRef, notification);
        reportTokenUsage(
          ctx,
          notification,
          backendRef.current?.turnId,
          isSubAgent,
        );
        if (guard?.intercepts(notification) === true) return;
        for (const event of adapter.handle(notification, isSubAgent)) {
          announceToolCall(ctx, event);
          stream.push(event);
        }
      },
      onServerRequest: (request) => permissions.handle(request),
      onAbort: (reason) => {
        stream.fail(reason);
        const session = sessionRef.current;
        if (session?.isIdle() === true) void session.dispose();
      },
    });

  const backend: CodexBackend = {
    process: codexProcess,
    threadId,
    turnId: null,
    live: { settings: ctx.settings },
    conversationId: ctx.conversationId,
    hostProjectRoot: ctx.hostProjectRoot,
    dmsAccess: dmsMcpAccessFor(ctx.settings),
    isSafeModeSkillIndexed,
    profile: options.profile,
    models,
    sentSystemPrompt: null,
    denials: () => permissions.consecutiveDenials(),
    resumeApprovals: () => permissions.resume(),
  };
  backendRef.current = backend;

  const abortController = new AbortController();
  abortController.signal.addEventListener("abort", () => {
    stream.fail(new Error(CODEX_TURN_ABORTED_MESSAGE));
  });
  const session = createAgentSession({
    events: stream.iterator,
    controls: {
      submitTurn: (input) => submitTurn(backend, input),
      interrupt: () => {
        permissions.cancelPending();
        interruptTurn(backend);
      },
      close: () => {
        stream.end();
        void options.mcpHttpRegistry.release(ctx.conversationId);
        return codexProcess.dispose();
      },
    },
    abortController,
    isWaitingForUser: ctx.isWaitingForUser,
    onDisposed: (disposal) => {
      live.delete(ctx.conversationId);
      ctx.onDisposed(disposal);
    },
  });

  sessionRef.current = session;
  live.set(ctx.conversationId, session);

  return {
    runTurn: (input, settings) => {
      backend.live.settings = settings;
      return session.sendTurn(input, resolveTimeoutMs(options));
    },
    interrupt: () => session.interrupt(),
    dispose: (reason) => session.dispose(reason),
    applySettings: (settings) => {
      backend.live.settings = settings;
    },
  };
}

/**
 * Oldest-first eviction: each live conversation holds its own app-server
 * process. A conversation whose turn runs keeps its own, whoever asks for one.
 */
function evictOverflow(live: Map<string, AgentSession>): void {
  for (const [conversationId, session] of live) {
    if (live.size < CODEX_MAX_LIVE_SESSIONS) return;
    if (!session.isIdle()) continue;
    live.delete(conversationId);
    void session.dispose();
  }
}

export function createCodexProvider(
  options: CodexProviderOptions,
): AgentProvider {
  const live = new Map<string, AgentSession>();
  return {
    createSession: (ctx) => {
      evictOverflow(live);
      return createProviderSession(options, ctx, live);
    },
  };
}
