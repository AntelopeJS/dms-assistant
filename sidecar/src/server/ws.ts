import type { IncomingMessage, Server } from "node:http";
import type { Duplex } from "node:stream";
import { setTimeout as sleep } from "node:timers/promises";
import { type WebSocket, WebSocketServer } from "ws";
import { createCallAudit } from "../audit/call-audit.js";
import { createCallLedger } from "../agent/call-ledger.js";
import { createHeldCalls } from "../agent/held-calls.js";
import { createConversationModes } from "../agent/conversation-modes.js";
import { createEditTracker, type EditTracker } from "../agent/edit-tracker.js";
import {
  createPermissionBus,
  type PermissionBus,
} from "../agent/permission-bus.js";
import {
  createQuestionBus,
  type QuestionAnswers,
  type QuestionBus,
  type QuestionRequest,
} from "../agent/question-bus.js";
import { TURN_RESTARTED_REASON } from "../agent/turn-end-reasons.js";
import {
  type Checkpoints,
  createCheckpoints,
} from "../checkpoints/checkpoints.js";
import { createShadowGit } from "../checkpoints/shadow-git.js";
import { WS_MAX_PAYLOAD_BYTES } from "../constants/attachments.js";
import { ASK_USER_TOOL_NAME } from "../constants/mcp.js";
import { DEFAULT_SETTINGS } from "../constants/settings.js";
import {
  SHUTDOWN_CHANGE_SETS_WAIT_MS,
  WS_CLIENT_CLOSE_GRACE_MS,
  WS_GOING_AWAY_CODE,
  WS_LOG_PREFIX,
  WS_PATH,
} from "../constants/ws.js";
import { createAnalystMcpServer } from "../mcp/sdk-binding.js";
import type {
  AiMcpServerDeps,
  AiMcpServerStaticDeps,
  TurnAsker,
} from "../mcp/types.js";
import { discardSavedSessions } from "../providers/registry.js";
import type { ProviderHostRuntime } from "../providers/types.js";
import type { LogsClient } from "../logs/logs-client.js";
import type { SkillSource } from "../skills/types.js";
import { createChangeSetStore } from "../state/change-sets.js";
import type { ConversationStore } from "../state/conversations.js";
import type { HostState } from "../state/host-state.js";
import type { ProductionProfile } from "../state/production-profile.js";
import type { SettingsStore } from "../state/settings-store.js";
import { buildAssistantRunner } from "./assistant-runners.js";
import {
  broadcastConversationList,
  emitDataResult,
  sendConversationMode,
} from "./chat-events.js";
import { isClientAuthorized } from "./client-auth.js";
import {
  createHostCommandRouter,
  type HostCommandSender,
} from "./host-command-router.js";
import { ownerOf, pageOf } from "./host-page.js";
import type {
  HostSocketRegistry,
  SocketSender,
} from "./host-socket-registry.js";
import type { SettingsApplier, SidecarBridge } from "./http.js";
import type { IdleShutdownController } from "./idle-shutdown.js";
import {
  createChatSocketRegistry,
  type ChatSocketRegistry,
} from "./chat-socket-registry.js";
import { createLiveTurnStore } from "./live-turns.js";
import { createReloadHold } from "./reload-hold.js";
import type { NavigationCompleter } from "./navigation-completer.js";
import { createPendingQueueStore } from "./pending-queue.js";
import {
  interruptConversation,
  onPermissionDecided,
  onPermissionPrompt,
  onQuestionAnswered,
  dropQuestionCard,
  onQuestionPrompt,
  onRulesChanged,
  permissionPolicy,
} from "./permission-events.js";
import { rawDataToText } from "./raw-data.js";
import { applySettings, dispatchMessage } from "./routing.js";
import type {
  ConnectionContext,
  RoutingConfig,
  SidecarServices,
} from "./services.js";
import { createDataToolMirrors } from "./data-tool-mirrors.js";
import { createMcpServerCache } from "./mcp-server-cache.js";
import { createMemberCredential } from "./member-credential.js";
import { renewTurnCredentials } from "./turn-credentials.js";
import { createTurnRegistry } from "./turn-registry.js";

export interface AttachWsServerOptions {
  clientToken: string;
  hostProjectRoot: string;
  moduleRoots?: string[];
  skillDirs?: SkillSource[];
  conversationStore: ConversationStore;
  settingsStore?: SettingsStore;
  mcpDeps: AiMcpServerStaticDeps;
  logsClient: LogsClient;
  /**
   * What the sidecar's own runtime offers every provider. Neutral: the backends
   * are reached through the registry, never by name from here.
   */
  providerRuntime: ProviderHostRuntime;
  hostState: HostState;
  hostSocketRegistry: HostSocketRegistry;
  navigationCompleter: NavigationCompleter;
  idleController?: IdleShutdownController;
  permissionBus?: PermissionBus;
  chatSocketRegistry?: ChatSocketRegistry;
  settingsApplier?: SettingsApplier;
  /** Started by the caller; absent, change sets are off. */
  checkpoints?: Checkpoints;
  /** Filled with the live services, for the HTTP routes that read them. */
  bridge?: SidecarBridge;
  /** Core's development flag: Builder runs only when it is set. */
  isDevelopment: boolean;
  /** What the backend derived from its config in production; absent in development. */
  productionProfile?: ProductionProfile;
}

const NOOP_IDLE_CONTROLLER: IdleShutdownController = {
  increment: () => {},
  decrement: () => {},
  touch: () => {},
};

const NOOP_SETTINGS_STORE: SettingsStore = {
  get: () => DEFAULT_SETTINGS,
  lockedKeys: () => [],
  set: () => {},
  load: () => Promise.resolve(),
  flush: () => Promise.resolve(),
};

interface AttachWsServerResult {
  /**
   * Cuts the running turns and closes every socket. Resolves once the
   * transcripts are on disk and the cut turns have recorded their change sets,
   * or had `SHUTDOWN_CHANGE_SETS_WAIT_MS` to.
   */
  close: () => Promise<void>;
}

function bindConnection(socket: WebSocket, config: RoutingConfig): void {
  const ctx: ConnectionContext = {
    ...config,
    actor: null,
    credential: createMemberCredential((frame) => socket.send(frame)),
  };
  config.connections.add(ctx);
  config.idleController.increment();
  let isCounted = true;
  const uncount = (): void => {
    if (!isCounted) return;
    isCounted = false;
    config.idleController.decrement();
  };
  socket.on("message", (data) => {
    const raw = rawDataToText(data);
    dispatchMessage(socket, raw, ctx);
    if (config.reloadHold.isHost(socket)) uncount();
  });
  socket.on("error", (err) => {
    console.warn(`${WS_LOG_PREFIX} socket error: ${err.message}`);
  });
  socket.on("close", (code) => {
    config.hostSocketRegistry.clear(socket);
    config.chatSocketRegistry.clear(socket);
    config.reloadHold.detach(socket);
    config.connections.delete(ctx);
    renewTurnCredentials(config);
    uncount();
    console.log(`${WS_LOG_PREFIX} close code=${code}`);
  });
}

/**
 * Tools are bound per conversation so ask_user can reach the right chat: no
 * MCP transport carries our conversationId down to a tool handler, so it is
 * closed over here instead. Shared by both bindings.
 */
function buildMcpDepsFactory(
  staticDeps: AiMcpServerStaticDeps,
  holder: ServicesHolder,
  hostCommandsOf: (conversationId: string) => HostCommandSender,
): (conversationId: string) => AiMcpServerDeps {
  return (conversationId) => ({
    ...staticDeps,
    conversationId,
    getCurrentPage: () => pageOf(services(holder), conversationId),
    sendToHost: hostCommandsOf(conversationId),
    waitForLanding: (path, timeoutMs) =>
      services(holder).navigationCompleter.waitFor(
        ownerOf(services(holder), conversationId),
        path,
        timeoutMs,
      ),
    requestQuestion: (req) => askUser(services(holder), req),
    currentAsker: () => askerOf(services(holder), conversationId),
    dataTools: services(holder).dataToolMirrors.of(conversationId),
  });
}

function askerOf(
  current: SidecarServices,
  conversationId: string,
): TurnAsker | undefined {
  const actor = current.turnActors.get(conversationId);
  if (actor === undefined) return undefined;
  return {
    userId: actor.userId,
    tenantId: actor.tenantId,
    memberToken: current.turnCredentials.get(conversationId)?.token,
  };
}

/** Paired with its ask_user call so the question ends with the call. */
function askUser(
  current: SidecarServices,
  req: QuestionRequest,
): Promise<QuestionAnswers> {
  const callId = current.callLedger.claim(
    req.conversationId,
    ASK_USER_TOOL_NAME,
    { questions: req.questions },
  );
  return current.questionBus.requestQuestion({ ...req, callId });
}

function buildWss(config: RoutingConfig): WebSocketServer {
  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: WS_MAX_PAYLOAD_BYTES,
  });
  wss.on("connection", (socket) => {
    bindConnection(socket, config);
  });
  return wss;
}

function extractPath(req: IncomingMessage): string {
  const url = req.url ?? "/";
  return url.split("?")[0] ?? "/";
}

function makeUpgradeHandler(
  wss: WebSocketServer,
  clientToken: string,
): (req: IncomingMessage, socket: Duplex, head: Buffer) => void {
  return (req, socket, head) => {
    socket.on("error", () => socket.destroy());
    if (!isClientAuthorized(req, clientToken)) {
      socket.end("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
      return;
    }
    if (extractPath(req) !== WS_PATH) {
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (client) => {
      wss.emit("connection", client, req);
    });
  };
}

function closeClients(wss: WebSocketServer): void {
  for (const client of wss.clients) {
    client.close(WS_GOING_AWAY_CODE);
    setTimeout(() => client.terminate(), WS_CLIENT_CLOSE_GRACE_MS).unref();
  }
}

async function closeWss(wss: WebSocketServer): Promise<void> {
  const closed = new Promise<void>((resolveClose) => {
    wss.close(() => resolveClose());
  });
  closeClients(wss);
  await closed;
}

interface ServicesHolder {
  current: SidecarServices | null;
}

function services(holder: ServicesHolder): SidecarServices {
  if (holder.current === null) throw new Error("sidecar services not ready");
  return holder.current;
}

function buildPermissionBus(
  options: AttachWsServerOptions,
  holder: ServicesHolder,
): PermissionBus {
  if (options.permissionBus !== undefined) return options.permissionBus;
  return createPermissionBus({
    getPolicy: () => permissionPolicy(services(holder)),
    onPromptChat: (request) => onPermissionPrompt(services(holder), request),
    onDecided: (record) => onPermissionDecided(services(holder), record),
    onRulesChanged: (conversationId) =>
      onRulesChanged(services(holder), conversationId),
    onDenyAll: (conversationId) =>
      interruptConversation(services(holder), conversationId),
    heldCalls: {
      holdOf: (conversationId, call) =>
        services(holder).heldCalls.holdOf(conversationId, call),
    },
  });
}

function buildQuestionBus(holder: ServicesHolder): QuestionBus {
  return createQuestionBus({
    onPromptChat: (question) => onQuestionPrompt(services(holder), question),
    onAnswered: (question, reply) =>
      onQuestionAnswered(services(holder), question, reply),
    onExpired: (question) => dropQuestionCard(services(holder), question),
    onSettled: () => broadcastConversationList(services(holder)),
  });
}

/** Change sets off: no git, nothing recorded. */
function createDisabledCheckpoints(): Checkpoints {
  return createCheckpoints({
    git: createShadowGit({ gitDir: "", workTree: "", extraExcludes: [] }),
    store: createChangeSetStore(""),
  });
}

function onModeChanged(holder: ServicesHolder, conversationId: string): void {
  const current = services(holder);
  current.runner.refreshSession(conversationId);
  sendConversationMode(current, conversationId);
  broadcastConversationList(current);
}

interface ServiceParts {
  options: AttachWsServerOptions;
  holder: ServicesHolder;
  chatSocketRegistry: ChatSocketRegistry;
  settingsStore: SettingsStore;
  editTracker: EditTracker;
}

function buildServices(parts: ServiceParts): RoutingConfig {
  const { options, holder, chatSocketRegistry, settingsStore } = parts;
  const viewers = new WeakMap<SocketSender, string>();
  const hostCommandsOf = createHostCommandRouter({
    hosts: options.hostSocketRegistry,
    chats: chatSocketRegistry,
    conversations: options.conversationStore,
    viewers,
  });
  const createMcpDeps = buildMcpDepsFactory(
    options.mcpDeps,
    holder,
    hostCommandsOf,
  );
  const idleController = options.idleController ?? NOOP_IDLE_CONTROLLER;
  const dataToolMirrors = createDataToolMirrors({
    client: options.mcpDeps.dmsData,
    permissionBus: () => services(holder).permissionBus,
    askerOf: (conversationId) => askerOf(services(holder), conversationId),
    notify: (conversationId, event) =>
      services(holder).chatSocketRegistry.send(conversationId, event),
    claimCallId: (conversationId, toolName, args) =>
      services(holder).callLedger.claim(conversationId, toolName, args),
    deliverToUser: (conversationId, text, callId) =>
      emitDataResult(services(holder), conversationId, text, callId),
  });
  const builderServers = createMcpServerCache(createMcpDeps);
  const analystServers = createMcpServerCache(
    createMcpDeps,
    createAnalystMcpServer,
  );
  return {
    hostProjectRoot: options.hostProjectRoot,
    conversationStore: options.conversationStore,
    settingsStore,
    createMcpServer: (conversationId) => builderServers.get(conversationId),
    createAnalystMcpServer: (conversationId) =>
      analystServers.get(conversationId),
    forgetMcpServers: (conversationId) => {
      builderServers.forget(conversationId);
      analystServers.forget(conversationId);
      dataToolMirrors.forget(conversationId);
    },
    dataToolMirrors,
    isDevelopment: options.isDevelopment,
    profile: options.productionProfile,
    questionBus: buildQuestionBus(holder),
    editTracker: parts.editTracker,
    logsClient: options.logsClient,
    moduleRoots: options.moduleRoots ?? [],
    hostState: options.hostState,
    hostSocketRegistry: options.hostSocketRegistry,
    chatSocketRegistry,
    permissionBus: buildPermissionBus(options, holder),
    navigationCompleter: options.navigationCompleter,
    idleController,
    runner: buildAssistantRunner(options, settingsStore.get(), {
      createMcpDeps,
      conversationModes: () => services(holder).conversationModes,
    }),
    liveTurns: createLiveTurnStore(),
    pendingQueue: createPendingQueueStore(),
    conversationModes: createConversationModes({
      conversationStore: options.conversationStore,
      settingsStore,
      defaultAssistant: options.isDevelopment ? "builder" : "analyst",
      onChanged: (conversationId) => onModeChanged(holder, conversationId),
    }),
    checkpoints: options.checkpoints ?? createDisabledCheckpoints(),
    callAudit: createCallAudit(),
    callLedger: createCallLedger(),
    heldCalls: createHeldCalls(),
    reloadHold: createReloadHold(),
    turns: createTurnRegistry(),
    discardSessions: (conversationId, saved) =>
      discardSavedSessions(
        options.providerRuntime.stateDir,
        conversationId,
        saved,
      ),
    viewers,
    turnActors: new Map(),
    turnCredentials: new Map(),
    connections: new Set(),
  };
}

/**
 * When a settings applier is supplied it is pointed at this connection's
 * services, so the HTTP Settings page applies changes through the same path as
 * the chat's socket.
 */
export function attachWsServer(
  httpServer: Server,
  options: AttachWsServerOptions,
): AttachWsServerResult {
  const holder: ServicesHolder = { current: null };
  const config = buildServices({
    options,
    holder,
    chatSocketRegistry:
      options.chatSocketRegistry ?? createChatSocketRegistry(),
    settingsStore: options.settingsStore ?? NOOP_SETTINGS_STORE,
    editTracker: createEditTracker(),
  });
  holder.current = config;
  if (options.bridge !== undefined) {
    options.bridge.services = config;
  }
  if (options.settingsApplier) {
    options.settingsApplier.apply = (next) => applySettings(config, next);
  }
  const wss = buildWss(config);
  const onUpgrade = makeUpgradeHandler(wss, options.clientToken);
  httpServer.on("upgrade", onUpgrade);
  return {
    close: async () => {
      httpServer.removeListener("upgrade", onUpgrade);
      const turnsEnded = config.turns.close();
      await config.runner.dispose(TURN_RESTARTED_REASON);
      await closeWss(wss);
      await config.conversationStore.flush();
      await Promise.race([
        turnsEnded,
        sleep(SHUTDOWN_CHANGE_SETS_WAIT_MS, undefined, { ref: false }),
      ]);
    },
  };
}
