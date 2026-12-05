import type {
  AgentProvider,
  AgentProviderOptions,
  ProviderSession,
  ProviderSessionContext,
  TurnInput,
} from "../../agent/provider.js";
import { isLiveReadItem } from "../../agent/item-kinds.js";
import type { RunnerEvent } from "../../agent/runner-events.js";
import { createAgentSession } from "../../agent/session.js";
import { buildProjectSystemPrompt } from "../../agent/system-prompt.js";
import { TURN_IDLE_TIMEOUT_MS } from "../../constants/agent.js";
import { ACP_AGENTS, type AcpAgentName } from "../../constants/acp-agents.js";
import {
  ACP_MAX_LIVE_SESSIONS,
  ACP_SESSION_CANCEL_METHOD,
  ACP_SESSION_PROMPT_METHOD,
  ACP_SESSION_UPDATE_METHOD,
  ACP_STOP_REASON_MESSAGES,
  ACP_TURN_ABORTED_MESSAGE,
} from "../../constants/acp.js";
import { type DmsMcpAccess, dmsMcpAccessFor } from "../../mcp/dms-server.js";
import type { McpHttpRegistry } from "../../mcp/http-binding.js";
import type { AiMcpServerDeps } from "../../mcp/types.js";
import type { TurnSettings } from "../../state/settings-types.js";
import { createRunnerEventStream } from "../codex/event-stream.js";
import type { StopGraces } from "../codex/stop.js";
import type { JsonRpcNotification } from "../json-rpc.js";
import { type AcpAdapter, createAcpAdapter } from "./adapter.js";
import { cliMissingReason, notSignedInReason } from "./availability.js";
import { currentLookup, resolveAcpLaunch } from "./cli.js";
import {
  chatMcpServer,
  dmsMcpServer,
  warnHttpMcpUnsupported,
} from "./mcp-servers.js";
import { createAcpPermissionHandler } from "./permissions.js";
import { spawnAcpProcess, type AcpProcess } from "./process.js";
import { buildPromptBlocks, type PromptBlock } from "./prompt.js";
import {
  type AgentCapabilities,
  parseSessionUpdate,
  type PromptResult,
  promptResultSchema,
} from "./schemas.js";
import {
  type AcpMcpServer,
  initializeAgent,
  openAgentSession,
} from "./session.js";
import { isAuthRequired, recordAcpSignIn } from "./sign-in.js";

/** What the module hands down from the neutral ProviderRuntime. */
interface AcpRuntimeDeps {
  mcpHttpRegistry: McpHttpRegistry;
  getMcpUrl: () => string;
  /** How long each stop step waits for an agent to exit. */
  stopGraces?: StopGraces;
}

export interface AcpProviderOptions
  extends AgentProviderOptions, AcpRuntimeDeps {
  agent: AcpAgentName;
  createMcpDeps: (conversationId: string) => AiMcpServerDeps;
}

interface AcpBackend {
  process: AcpProcess;
  state: OpenState;
  sessionId: string;
  capabilities: AgentCapabilities;
  adapter: AcpAdapter;
  live: { settings: TurnSettings };
  /** The project prompt as the agent was last given it, absent until the first prompt. */
  sentSystemPrompt: string | null;
  conversationId: string;
  hostProjectRoot: string;
  resumeApprovals: () => void;
  push: (events: readonly RunnerEvent[]) => void;
}

interface BackendRef {
  current: AcpBackend | null;
}

/**
 * When the agent's updates are the conversation's: once its session is open,
 * and only while a turn runs.
 */
interface OpenState {
  sessionId: string | null;
  /**
   * Set when a prompt is sent, cleared when its answer arrives or it fails. An
   * update outside a turn belongs to no turn, and would otherwise be handed to
   * the next one.
   */
  isTurnRunning: boolean;
}

function announceMcpCalls(
  ctx: ProviderSessionContext,
  events: readonly RunnerEvent[],
): void {
  for (const event of events) {
    if (event.type !== "tool_use" || event.item.type !== "mcp_tool") continue;
    ctx.onToolAnnounced?.(event.callId, event.item);
  }
}

/**
 * The agent runs a call without waiting on the chat, so the reloads the turn
 * holds are released as soon as it names one that reads the running app,
 * before the call runs, and not only when it asks permission for it.
 */
function releaseForLiveReads(
  ctx: ProviderSessionContext,
  events: readonly RunnerEvent[],
): void {
  const readsLiveApp = events.some(
    (event) =>
      (event.type === "tool_use" || event.type === "activity") &&
      event.item !== undefined &&
      isLiveReadItem(event.item),
  );
  if (readsLiveApp) void ctx.beforeLiveRead?.();
}

/**
 * The updates the agent sends while a session opens are its history, replayed
 * by `session/load`: nothing of the turn that follows.
 */
function isOfOpenSession(state: OpenState, sessionId: string): boolean {
  return state.sessionId !== null && state.sessionId === sessionId;
}

function reportTokenUsage(
  ctx: ProviderSessionContext,
  result: PromptResult,
): void {
  const { usage } = result;
  if (usage === undefined || usage === null) return;
  const inputTokens = usage.inputTokens ?? 0;
  const outputTokens = usage.outputTokens ?? 0;
  ctx.onTokenUsage?.({
    inputTokens,
    outputTokens,
    totalTokens: usage.totalTokens ?? inputTokens + outputTokens,
    cacheReadTokens: usage.cachedReadTokens ?? 0,
  });
}

/**
 * The events a turn ends with: the calls still running as stopped, a reason
 * when the agent stopped for any but a finished or an interrupted turn, and
 * `done`.
 */
function endOfTurn(
  options: AcpProviderOptions,
  backend: AcpBackend,
  result: PromptResult,
): RunnerEvent[] {
  const stopped = backend.adapter.finishTurn();
  const reason = Object.entries(ACP_STOP_REASON_MESSAGES).find(
    ([stopReason]) => stopReason === result.stopReason,
  );
  if (reason === undefined) return [...stopped, { type: "done" }];
  const message = `${ACP_AGENTS[options.agent].label} ${reason[1]}`;
  return [...stopped, { type: "error", message }, { type: "done" }];
}

/** The events a turn ends with when the agent refused the prompt: a lost sign-in, or its own message. */
function failureOfTurn(
  options: AcpProviderOptions,
  backend: AcpBackend,
  error: Error,
): RunnerEvent[] {
  const stopped = backend.adapter.finishTurn();
  if (isAuthRequired(error)) recordAcpSignIn(options.agent, "signed-out");
  const message = isAuthRequired(error)
    ? notSignedInReason(options.agent)
    : error.message;
  return [...stopped, { type: "error", message }, { type: "done" }];
}

/**
 * Sends the prompt without waiting for its answer, which arrives when the turn
 * is over: the turn's events reach the session through the stream, and its
 * end through this answer. The prompt's failure is the turn's failure.
 */
function sendPrompt(
  options: AcpProviderOptions,
  ctx: ProviderSessionContext,
  backend: AcpBackend,
  blocks: PromptBlock[],
): void {
  backend.state.isTurnRunning = true;
  backend.process.client
    .requestDecoded(promptResultSchema, ACP_SESSION_PROMPT_METHOD, {
      sessionId: backend.sessionId,
      prompt: blocks,
    })
    .then((result) => {
      backend.state.isTurnRunning = false;
      reportTokenUsage(ctx, result);
      backend.push(endOfTurn(options, backend, result));
    })
    .catch((error: unknown) => {
      backend.state.isTurnRunning = false;
      const reason = error instanceof Error ? error : new Error(String(error));
      backend.push(failureOfTurn(options, backend, reason));
    });
}

/**
 * Hands one turn to the agent. The turn's checkpoint is taken first, since no
 * write the agent makes can be held back: whatever it writes between here and
 * the end of the turn is the turn's change set. The project prompt leads the
 * first prompt of a session, and the prompt that follows a change of it or a
 * compaction, which is when the agent may have lost it.
 */
async function submitTurn(
  options: AcpProviderOptions,
  ctx: ProviderSessionContext,
  backend: AcpBackend,
  input: TurnInput,
): Promise<void> {
  backend.resumeApprovals();
  await ctx.beforeMutation?.();
  const systemPrompt = await buildProjectSystemPrompt(backend.hostProjectRoot);
  const isCompacted = backend.adapter.takeCompaction();
  const isDue = isCompacted || systemPrompt !== backend.sentSystemPrompt;
  const blocks = await buildPromptBlocks(
    isDue ? systemPrompt : undefined,
    input.text,
    input.attachments,
    {
      hostProjectRoot: backend.hostProjectRoot,
      conversationId: backend.conversationId,
      acceptsImages: backend.capabilities.image,
    },
  );
  backend.sentSystemPrompt = systemPrompt;
  sendPrompt(options, ctx, backend, blocks);
}

/** Cancels the running turn: a notification, which the agent answers by ending the prompt as cancelled. */
function interruptTurn(backend: AcpBackend): void {
  backend.process.client.notify(ACP_SESSION_CANCEL_METHOD, {
    sessionId: backend.sessionId,
  });
}

function resolveTimeoutMs(options: AcpProviderOptions): number {
  return options.timeoutMs ?? TURN_IDLE_TIMEOUT_MS;
}

interface OpenedAgent {
  process: AcpProcess;
  capabilities: AgentCapabilities;
  sessionId: string;
  model: string | undefined;
  /** Releases the conversation's MCP endpoint, when it registered one. */
  releaseMcp: () => Promise<void>;
}

/**
 * The servers the agent is asked to start: the DMS over stdio, with the
 * access the conversation's scope gives, and the chat's own tools over HTTP
 * when the agent declares it takes them.
 */
async function mcpServersFor(
  options: AcpProviderOptions,
  ctx: ProviderSessionContext,
  capabilities: AgentCapabilities,
): Promise<{ servers: AcpMcpServer[]; releaseMcp: () => Promise<void> }> {
  const access: DmsMcpAccess = dmsMcpAccessFor(ctx.settings);
  const servers = [dmsMcpServer(ctx.hostProjectRoot, access)];
  if (!capabilities.mcpHttp) {
    warnHttpMcpUnsupported(ACP_AGENTS[options.agent].label);
    return { servers, releaseMcp: () => Promise.resolve() };
  }
  const token = await options.mcpHttpRegistry.register(
    options.createMcpDeps(ctx.conversationId),
  );
  servers.push(chatMcpServer(options.getMcpUrl(), token));
  return {
    servers,
    releaseMcp: () => options.mcpHttpRegistry.release(ctx.conversationId),
  };
}

/**
 * Starts the agent, opens the conversation's session on it and records that it
 * has a sign-in. Whatever was acquired is released before a failure is
 * rethrown, and one that says the agent has no sign-in is recorded and
 * reported as the sign-in reason.
 */
async function openAgent(
  options: AcpProviderOptions,
  ctx: ProviderSessionContext,
  handlers: Parameters<typeof spawnAcpProcess>[0]["handlers"],
): Promise<OpenedAgent> {
  const launch = resolveAcpLaunch(
    options.agent,
    currentLookup(ctx.hostProjectRoot),
  );
  if (launch === undefined) throw new Error(cliMissingReason(options.agent));
  const { label } = ACP_AGENTS[options.agent];
  const agentProcess = spawnAcpProcess({
    agent: options.agent,
    launch,
    hostProjectRoot: ctx.hostProjectRoot,
    handlers,
    stopGraces: options.stopGraces,
  });
  let releaseMcp = (): Promise<void> => Promise.resolve();
  try {
    const capabilities = await initializeAgent(agentProcess.client, label);
    const mcp = await mcpServersFor(options, ctx, capabilities);
    releaseMcp = mcp.releaseMcp;
    const opened = await openAgentSession(agentProcess.client, capabilities, {
      label,
      cwd: ctx.hostProjectRoot,
      mcpServers: mcp.servers,
      savedSessionId: ctx.savedSessionId,
    });
    recordAcpSignIn(options.agent, "signed-in");
    return { process: agentProcess, capabilities, releaseMcp, ...opened };
  } catch (error) {
    await agentProcess.dispose();
    await releaseMcp().catch(() => undefined);
    if (error instanceof Error && isAuthRequired(error)) {
      recordAcpSignIn(options.agent, "signed-out");
      throw new Error(notSignedInReason(options.agent));
    }
    throw error;
  }
}

function updateHandler(
  ctx: ProviderSessionContext,
  state: OpenState,
  adapter: AcpAdapter,
  push: (events: readonly RunnerEvent[]) => void,
): (notification: JsonRpcNotification) => void {
  return (notification) => {
    if (notification.method !== ACP_SESSION_UPDATE_METHOD) return;
    const parsed = parseSessionUpdate(notification.params);
    if (
      parsed === undefined ||
      !state.isTurnRunning ||
      !isOfOpenSession(state, parsed.sessionId)
    ) {
      return;
    }
    const events = adapter.handleUpdate(parsed.update);
    announceMcpCalls(ctx, events);
    releaseForLiveReads(ctx, events);
    push(events);
  };
}

/**
 * Opens the process and builds the session around it. Nothing else listens to
 * the abort signal on this path: the agent keeps streaming regardless, so
 * failing the event stream is what turns an abort (the idle timeout, or the
 * fallback behind an ignored interrupt) into a terminal error instead of a
 * turn that never ends.
 */
async function createProviderSession(
  options: AcpProviderOptions,
  ctx: ProviderSessionContext,
  live: Map<string, ProviderSession>,
): Promise<ProviderSession> {
  const stream = createRunnerEventStream();
  const adapter = createAcpAdapter();
  const state: OpenState = { sessionId: null, isTurnRunning: false };
  const backendRef: BackendRef = { current: null };
  const push = (events: readonly RunnerEvent[]): void => {
    for (const event of events) stream.push(event);
  };
  const permissions = createAcpPermissionHandler({
    conversationId: ctx.conversationId,
    permissionBus: ctx.permissionBus,
    getSettings: () => backendRef.current?.live.settings ?? ctx.settings,
    hostProjectRoot: ctx.hostProjectRoot,
    moduleRoots: options.moduleRoots ?? [],
    nameCall: (request) => {
      const named = adapter.nameCall(request.toolCall);
      announceMcpCalls(ctx, named.events);
      push(named.events);
      return named.call;
    },
    onToolDecision: ctx.onToolDecision,
    beforeMutation: ctx.beforeMutation,
    beforeLiveRead: ctx.beforeLiveRead,
    isHeldCall: ctx.isHeldCall,
  });
  const opened = await openAgent(options, ctx, {
    onNotification: updateHandler(ctx, state, adapter, push),
    onServerRequest: (request) => permissions.handle(request),
    onAbort: (reason) => stream.fail(reason),
  });
  state.sessionId = opened.sessionId;
  ctx.onSessionSaved?.(opened.sessionId);
  if (opened.model !== undefined) ctx.onModelUsed?.(opened.model);
  const backend: AcpBackend = {
    process: opened.process,
    state,
    sessionId: opened.sessionId,
    capabilities: opened.capabilities,
    adapter,
    live: { settings: ctx.settings },
    sentSystemPrompt: null,
    conversationId: ctx.conversationId,
    hostProjectRoot: ctx.hostProjectRoot,
    resumeApprovals: () => permissions.resume(),
    push,
  };
  backendRef.current = backend;
  const abortController = new AbortController();
  abortController.signal.addEventListener("abort", () => {
    stream.fail(new Error(ACP_TURN_ABORTED_MESSAGE));
  });
  const session = createAgentSession({
    events: stream.iterator,
    controls: {
      submitTurn: (input) => submitTurn(options, ctx, backend, input),
      interrupt: () => {
        permissions.cancelPending();
        interruptTurn(backend);
      },
      close: () => {
        stream.end();
        return Promise.all([
          opened.releaseMcp(),
          opened.process.dispose(),
        ]).then(() => undefined);
      },
    },
    abortController,
    onDisposed: (disposal) => {
      live.delete(ctx.conversationId);
      ctx.onDisposed(disposal);
    },
  });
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

/** Oldest-first eviction: each live conversation holds its own agent process. */
function evictOverflow(live: Map<string, ProviderSession>): void {
  while (live.size >= ACP_MAX_LIVE_SESSIONS) {
    const oldest = live.keys().next();
    if (oldest.done === true) return;
    const session = live.get(oldest.value);
    live.delete(oldest.value);
    if (session !== undefined) void session.dispose();
  }
}

export function createAcpProvider(options: AcpProviderOptions): AgentProvider {
  const live = new Map<string, ProviderSession>();
  return {
    createSession: async (ctx) => {
      evictOverflow(live);
      const session = await createProviderSession(options, ctx, live);
      live.set(ctx.conversationId, session);
      return session;
    },
  };
}
