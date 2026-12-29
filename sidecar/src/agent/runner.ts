import { effectiveGenerationMode } from "../builder/capability.js";
import { RUNNER_CLOSED_MESSAGE } from "../constants/agent.js";
import { UNKNOWN_PAGE_PATH } from "../constants/host-state.js";
import { DEFAULT_SETTINGS } from "../constants/settings.js";
import type { AiMcpServer } from "../mcp/types.js";
import type {
  AttachmentType,
  FocusBlockType,
  MemberAiCredential,
} from "../protocol/messages.js";
import type { CurrentPage } from "../state/host-state.js";
import {
  type AppSettings,
  type TurnSettings,
} from "../state/settings-types.js";
import type { TokenUsage } from "../state/types.js";
import { memberCredentialKey } from "./member-credential-key.js";
import { createDisposalTracker, type DisposalTracker } from "./disposals.js";
import { conversationSettings, defaultModeOf } from "./effective-mode.js";
import { prependHostContext } from "./host-context.js";
import type { PermissionBus } from "./permission-bus.js";
import type { QuestionAnswers, QuestionRequest } from "./question-bus.js";
import type {
  AgentProvider,
  ProviderSession,
  ToolCallHooks,
} from "./provider.js";
import type { RunnerError, RunnerEvent } from "./runner-events.js";

/**
 * The page a turn is grounded with when the user removed the page chip.
 * Builder still states its mode line without the page; Analyst states nothing.
 */
const WITHOUT_PAGE: CurrentPage = { path: UNKNOWN_PAGE_PATH };

export interface RunnerContext extends ToolCallHooks {
  conversationId: string;
  hostProjectRoot: string;
  /**
   * Reads the host's displayed page live. Called at turn start to build the
   * per-turn host-context block, and at session creation for the initial prompt.
   */
  getCurrentPage: () => CurrentPage;
  /**
   * Files the user attached to this turn. How they are carried to the agent is
   * the provider's business.
   */
  attachments?: AttachmentType[];
  /**
   * The member's own credential, present only when turns run on it. The
   * conversation's session runs on it, and is opened again when it changes.
   */
  memberCredential?: MemberAiCredential;
  /** Whether the user stopped the turn: read before the session, once open, takes it. */
  isStopped?: () => boolean;
  /** False when the user removed the page chip from the composer. */
  includePageContext?: boolean;
  /** The mockup block the user asked about, stated in the host context. */
  focusBlock?: FocusBlockType;
  permissionBus?: PermissionBus;
  requestQuestion?: (req: QuestionRequest) => Promise<QuestionAnswers>;
  /**
   * Built lazily: the server is consumed once, when the session opens, never
   * per turn. A provider that registers an HTTP endpoint would otherwise mint a
   * fresh binding on every turn.
   */
  createMcpServer?: () => AiMcpServer;
  /**
   * Tokens one model call cost, so the connection layer can keep a running
   * total per conversation.
   */
  onTokenUsage?: (usage: TokenUsage) => void;
  onModelUsed?: (model: string) => void;
  onModelFallback?: (fallback: { requested: string; used: string }) => void;
  onAutoRefused?: (model: string) => void;
  /** See `ProviderSessionContext.savedSessionId`. */
  savedSessionId?: string;
  /** See `ProviderSessionContext.onSessionSaved`. */
  onSessionSaved?: (id: string) => void;
}

export interface AgentRunner {
  start(message: string, ctx: RunnerContext): AsyncIterable<RunnerEvent>;
  interruptSession(conversationId: string): void;
  /** Resolves once the conversation's backend has released everything. */
  disposeSession(conversationId: string): Promise<void>;
  /**
   * Live sessions keep their context across a settings change: the new settings
   * reach every open session, and every subsequent turn carries them.
   */
  applySettings(settings: AppSettings): void;
  /**
   * Re-reads one conversation's settings (its mode or scope changed) and hands
   * them to its live session, if any.
   */
  refreshSession(conversationId: string): void;
  /**
   * Disposes every session, ending a running turn with `reason` when given, and
   * resolves once every backend has released everything and every running turn
   * has ended: the sessions that already tore themselves down, and those still
   * opening, included. The runner opens no session afterwards.
   */
  dispose(reason?: RunnerError): Promise<void>;
}

/** A conversation's settings: the global ones with its own mode and scope. */
export type ConversationSettingsResolver = (
  conversationId: string,
  settings: AppSettings,
) => TurnSettings;

/** The text a turn hands the provider: the user's message, grounded. */
export type TurnGrounding = (
  message: string,
  page: CurrentPage,
  settings: AppSettings,
  focusBlock?: FocusBlockType,
) => string;

export interface AgentRunnerOptions {
  settings?: AppSettings;
  resolveSettings?: ConversationSettingsResolver;
  /** Absent, the host-context block (page and scope) is prepended. */
  ground?: TurnGrounding;
}

interface SessionManager {
  provider: AgentProvider;
  sessions: Map<string, ProviderSession>;
  /** What each live session's member credential was: see `memberCredentialKey`. */
  credentialKeys: Map<string, string | undefined>;
  settings: AppSettings;
  resolveSettings: ConversationSettingsResolver;
  ground: TurnGrounding;
  disposals: DisposalTracker;
  isClosed: boolean;
}

function groundWithHostContext(
  message: string,
  page: CurrentPage,
  settings: AppSettings,
  focusBlock?: FocusBlockType,
): string {
  return prependHostContext(
    message,
    page,
    effectiveGenerationMode(settings.generationMode),
    focusBlock,
  );
}

function settingsOf(manager: SessionManager, conversationId: string) {
  return manager.resolveSettings(conversationId, manager.settings);
}

function onProviderDefaultMode(
  _conversationId: string,
  settings: AppSettings,
): TurnSettings {
  return conversationSettings(settings, {
    mode: defaultModeOf(settings),
    generationMode: settings.generationMode,
    assistant: "builder",
  });
}

function createSession(
  manager: SessionManager,
  ctx: RunnerContext,
): Promise<ProviderSession> {
  return manager.provider.createSession({
    conversationId: ctx.conversationId,
    hostProjectRoot: ctx.hostProjectRoot,
    getCurrentPage: ctx.getCurrentPage,
    settings: settingsOf(manager, ctx.conversationId),
    memberCredential: ctx.memberCredential,
    permissionBus: ctx.permissionBus,
    requestQuestion: ctx.requestQuestion,
    mcpServer: ctx.createMcpServer?.(),
    onToolDecision: ctx.onToolDecision,
    onToolAnnounced: ctx.onToolAnnounced,
    beforeMutation: ctx.beforeMutation,
    beforeLiveRead: ctx.beforeLiveRead,
    isHeldCall: ctx.isHeldCall,
    isMemberConfirmed: ctx.isMemberConfirmed,
    onTokenUsage: ctx.onTokenUsage,
    onModelUsed: ctx.onModelUsed,
    onModelFallback: ctx.onModelFallback,
    onAutoRefused: ctx.onAutoRefused,
    savedSessionId: ctx.savedSessionId,
    onSessionSaved: ctx.onSessionSaved,
    isWaitingForUser: ctx.isWaitingForUser,
    onDisposed: (disposal) => {
      manager.sessions.delete(ctx.conversationId);
      manager.credentialKeys.delete(ctx.conversationId);
      manager.disposals.track(disposal);
    },
  });
}

function ignoreOutcome(): void {}

async function openSession(
  manager: SessionManager,
  ctx: RunnerContext,
): Promise<ProviderSession> {
  const session = await createSession(manager, ctx);
  if (manager.isClosed) {
    await session.dispose();
    throw new Error(RUNNER_CLOSED_MESSAGE);
  }
  manager.sessions.set(ctx.conversationId, session);
  manager.credentialKeys.set(
    ctx.conversationId,
    memberCredentialKey(ctx.memberCredential),
  );
  return session;
}

async function getOrCreateSession(
  manager: SessionManager,
  ctx: RunnerContext,
): Promise<ProviderSession> {
  const existing = manager.sessions.get(ctx.conversationId);
  if (existing !== undefined) {
    const key = memberCredentialKey(ctx.memberCredential);
    if (manager.credentialKeys.get(ctx.conversationId) === key) return existing;
    await disposeSession(manager, ctx.conversationId);
  }
  if (manager.isClosed) return Promise.reject(new Error(RUNNER_CLOSED_MESSAGE));
  const opening = openSession(manager, ctx);
  manager.disposals.track(opening.then(ignoreOutcome, ignoreOutcome));
  return opening;
}

async function* startTurn(
  manager: SessionManager,
  message: string,
  ctx: RunnerContext,
): AsyncIterable<RunnerEvent> {
  const session = await getOrCreateSession(manager, ctx);
  if (ctx.isStopped?.() === true) {
    yield { type: "done" };
    return;
  }
  const settings = settingsOf(manager, ctx.conversationId);
  const grounded = manager.ground(
    message,
    ctx.includePageContext === false ? WITHOUT_PAGE : ctx.getCurrentPage(),
    settings,
    ctx.focusBlock,
  );
  yield* session.runTurn(
    { text: grounded, attachments: ctx.attachments ?? [] },
    settings,
  );
}

function interruptSession(
  manager: SessionManager,
  conversationId: string,
): void {
  const session = manager.sessions.get(conversationId);
  if (session === undefined) return;
  session.interrupt();
}

function disposeSession(
  manager: SessionManager,
  conversationId: string,
): Promise<void> {
  const session = manager.sessions.get(conversationId);
  if (session === undefined) return Promise.resolve();
  manager.sessions.delete(conversationId);
  manager.credentialKeys.delete(conversationId);
  const disposal = session.dispose();
  manager.disposals.track(disposal);
  return disposal;
}

async function disposeAll(
  manager: SessionManager,
  reason?: RunnerError,
): Promise<void> {
  manager.isClosed = true;
  const sessions = [...manager.sessions.values()];
  manager.sessions.clear();
  for (const session of sessions) {
    manager.disposals.track(session.dispose(reason));
  }
  await manager.disposals.settle();
}

function applySettings(manager: SessionManager, settings: AppSettings): void {
  manager.settings = settings;
  for (const [conversationId, session] of manager.sessions) {
    session.applySettings?.(settingsOf(manager, conversationId));
  }
}

function refreshSession(manager: SessionManager, conversationId: string) {
  manager.sessions
    .get(conversationId)
    ?.applySettings?.(settingsOf(manager, conversationId));
}

export function createAgentRunner(
  provider: AgentProvider,
  options?: AgentRunnerOptions,
): AgentRunner {
  const manager: SessionManager = {
    provider,
    sessions: new Map(),
    credentialKeys: new Map(),
    settings: options?.settings ?? DEFAULT_SETTINGS,
    resolveSettings: options?.resolveSettings ?? onProviderDefaultMode,
    ground: options?.ground ?? groundWithHostContext,
    disposals: createDisposalTracker(),
    isClosed: false,
  };
  return {
    start: (message, ctx) => startTurn(manager, message, ctx),
    interruptSession: (conversationId) =>
      interruptSession(manager, conversationId),
    disposeSession: (conversationId) => disposeSession(manager, conversationId),
    applySettings: (settings) => applySettings(manager, settings),
    refreshSession: (conversationId) => refreshSession(manager, conversationId),
    dispose: (reason) => disposeAll(manager, reason),
  };
}
