import type { WebSocket } from "ws";
import { WS_LOG_PREFIX } from "../constants/ws.js";
import { EVENT_TYPES } from "../protocol/events.js";
import {
  AnyClientMessage,
  type AnyClientMessageType,
  type ChangeSetActionMsgType,
  type ClientHelloMsgType,
  MESSAGE_TYPES,
  ROLE,
  type ServerEchoReplyMsgType,
  type SettingsPatchType,
} from "../protocol/messages.js";
import { CLOSED_CONVERSATION_MESSAGES } from "../state/conversations.js";
import { mergeSettings, type SettingsStore } from "../state/settings-store.js";
import type { AppSettings } from "../state/settings-types.js";
import type { AgentRunner } from "../agent/runner.js";
import { UNKNOWN_CHANGE_SET_MESSAGE } from "../checkpoints/checkpoints.js";
import {
  broadcastConversationList,
  buildAskQuestionEvent,
  buildConversationListEvent,
  buildPermissionRequestEvent,
  buildSettingsUpdateEvent,
  buildSnapshotEvent,
  sendRulesState,
} from "./chat-events.js";
import type { ChatSocketRegistry } from "./chat-socket-registry.js";
import { type AccessScope, mayHandle, mayRunBuilder } from "./access.js";
import {
  handleActor,
  handleMemberAiCredential,
  handleMemberToken,
} from "./backend-frames.js";
import { handleChangeSetAction } from "./change-set-actions.js";
import {
  type ClientMessageHandler,
  on,
  onConversation,
  refusalOf,
  send,
  viewerOf,
} from "./message-gate.js";
import { interruptConversation } from "./permission-events.js";
import { forgetConversation } from "./forget-conversation.js";
import type { ConnectionContext } from "./services.js";
import {
  broadcastQueueState,
  buildQueueStateEvent,
  enqueueUserMessage,
  ensureDraining,
  lastUserMessage,
  logFailure,
  persistUserMessage,
  queueFollowUp,
  refuseFollowUp,
  runExclusive,
  runUserTurn,
  sendUserEcho,
} from "./conversation-runs.js";

export type { ConnectionContext } from "./services.js";

function replayLiveTurn(
  socket: WebSocket,
  ctx: ConnectionContext,
  conversationId: string,
): void {
  const events = ctx.liveTurns.replay(conversationId);
  if (events === null) return;
  send(socket, { type: EVENT_TYPES.RUN_RESUMED, conversationId });
  for (const event of events) send(socket, event);
}

/**
 * Replays a conversation's state to a socket, after its snapshot. The queue
 * state is always sent on re-attach, even when empty: the queue is the server's
 * authoritative state, so an empty payload must clear any stale client mirror
 * (e.g. follow-ups the server drained while the client was disconnected).
 */
function sendConversationState(
  socket: WebSocket,
  ctx: ConnectionContext,
  conversationId: string,
): void {
  replayLiveTurn(socket, ctx, conversationId);
  send(socket, buildQueueStateEvent(ctx, conversationId));
  send(socket, {
    type: EVENT_TYPES.CONVERSATION_MODE,
    ...ctx.conversationModes.describe(conversationId),
  });
  send(socket, {
    type: EVENT_TYPES.RULES_STATE,
    conversationId,
    rules: ctx.permissionBus.listRules(conversationId),
  });
  for (const request of ctx.permissionBus.getPendingForConversation(
    conversationId,
  )) {
    send(socket, buildPermissionRequestEvent(request));
  }
  for (const question of ctx.questionBus.getPendingForConversation(
    conversationId,
  )) {
    send(socket, buildAskQuestionEvent(question));
  }
}

function sendSnapshotIfKnown(
  socket: WebSocket,
  ctx: ConnectionContext,
  msg: ClientHelloMsgType,
): void {
  if (msg.role !== ROLE.CHAT) return;
  send(socket, buildSettingsUpdateEvent(ctx));
  if (msg.conversationId === undefined) return;
  const closure = ctx.conversationStore.closure(msg.conversationId);
  if (closure !== null) {
    send(socket, {
      type: EVENT_TYPES.CONVERSATION_CLOSED,
      conversationId: msg.conversationId,
      message: CLOSED_CONVERSATION_MESSAGES[closure],
    });
    return;
  }
  if (refusalOf(ctx, msg.conversationId) !== null) return;
  const snapshot = buildSnapshotEvent(ctx, msg.conversationId, msg.holds);
  if (snapshot !== null) send(socket, snapshot);
  sendConversationState(socket, ctx, msg.conversationId);
}

function registerSocket(
  socket: WebSocket,
  msg: ClientHelloMsgType,
  ctx: ConnectionContext,
): void {
  if (msg.role === ROLE.HOST) {
    ctx.hostSocketRegistry.set(socket);
    return;
  }
  if (msg.role === ROLE.RELOAD) {
    ctx.reloadHold.attach(socket);
    return;
  }
  if (
    msg.conversationId === undefined ||
    refusalOf(ctx, msg.conversationId) !== null
  ) {
    ctx.chatSocketRegistry.addChat(socket);
    return;
  }
  if (msg.follow === true) {
    ctx.chatSocketRegistry.follow(msg.conversationId, socket);
    return;
  }
  ctx.chatSocketRegistry.set(msg.conversationId, socket);
}

const handleHello = on(MESSAGE_TYPES.HELLO, (socket, msg, ctx) => {
  console.log(`${WS_LOG_PREFIX} hello role=${msg.role}`);
  registerSocket(socket, msg, ctx);
  sendSnapshotIfKnown(socket, ctx, msg);
  if (msg.role === ROLE.HOST || (msg.list === true && msg.follow !== true)) {
    send(socket, buildConversationListEvent(ctx, viewerOf(ctx)));
  }
});

const handleEcho = on(MESSAGE_TYPES.ECHO, (socket, msg) => {
  const reply: ServerEchoReplyMsgType = {
    type: MESSAGE_TYPES.ECHO_REPLY,
    payload: msg.payload,
    serverTimeMs: Date.now(),
  };
  socket.send(JSON.stringify(reply));
});

function accessScope(ctx: ConnectionContext): AccessScope {
  return { actor: ctx.actor, isDevelopment: ctx.isDevelopment };
}

/**
 * A conversation not started yet, about to start in Builder for an actor who
 * may not run it, starts in Analyst instead.
 */
function startInAnalystUnlessBuilder(
  ctx: ConnectionContext,
  conversationId: string,
): void {
  if (ctx.conversationStore.get(conversationId) !== null) return;
  if (mayRunBuilder(accessScope(ctx))) return;
  if (ctx.conversationModes.state(conversationId).assistant === "analyst") {
    return;
  }
  ctx.conversationModes.update(conversationId, { assistant: "analyst" });
}

/**
 * Records who asked, whom the turn runs as, and makes them the conversation's
 * owner when it has none: the first request a conversation receives from a
 * named actor.
 */
function noteAsker(ctx: ConnectionContext, conversationId: string): void {
  if (ctx.actor === null) return;
  ctx.turnActors.set(conversationId, ctx.actor);
  ctx.turnCredentials.set(conversationId, ctx.credential);
  startInAnalystUnlessBuilder(ctx, conversationId);
  ctx.conversationStore.claim(conversationId, ctx.actor.userId);
  const owner = ctx.conversationStore.get(conversationId)?.ownerId;
  if (owner === undefined) return;
  ctx.chatSocketRegistry.detachUnless(
    conversationId,
    (socket) => ctx.viewers.get(socket) === owner,
  );
}

/**
 * The user asked from this tab: its page is the one they mean, whichever of
 * their tabs reported last.
 */
async function showTabPage(ctx: ConnectionContext): Promise<void> {
  const viewer = viewerOf(ctx);
  if (ctx.tabPage === undefined) return;
  if (ctx.hostState.getCurrentPage(viewer).path === ctx.tabPage.path) return;
  await ctx.hostState.setCurrentPage(viewer, ctx.tabPage);
}

/**
 * If a drain is already active (the client sent an immediate message while the
 * server still considers a run in flight), the message is folded into the queue
 * so the one active drain runs it — preserving ordering and the single-writer
 * invariant.
 */
const runUserMessage = onConversation(
  MESSAGE_TYPES.USER_MESSAGE,
  async (socket, msg, ctx) => {
    noteAsker(ctx, msg.conversationId);
    if (!ctx.pendingQueue.tryStartDrain(msg.conversationId)) {
      enqueueUserMessage(ctx, msg, socket);
      void ensureDraining(ctx, msg.conversationId);
      return;
    }
    await runExclusive(ctx, msg.conversationId, async () => {
      persistUserMessage(ctx, msg.conversationId, msg);
      sendUserEcho(ctx, msg.conversationId, msg, socket);
      await showTabPage(ctx);
      await runUserTurn(ctx, msg.conversationId, msg);
    });
  },
);

/**
 * Re-runs the last request as it was typed; its attachments are not kept, so
 * a retry carries the text alone. The chat offers it as soon as the turn
 * failed, while that turn still records its change set: the retry waits for
 * it, and gives way to whatever was sent meanwhile.
 */
const handleRetryTurn = onConversation(
  MESSAGE_TYPES.RETRY_TURN,
  async (_s, msg, ctx) => {
    const last = lastUserMessage(ctx, msg.conversationId);
    if (last === undefined) return;
    await ctx.pendingQueue.whenDrained(msg.conversationId);
    if (lastUserMessage(ctx, msg.conversationId) !== last) return;
    if (!ctx.pendingQueue.tryStartDrain(msg.conversationId)) return;
    noteAsker(ctx, msg.conversationId);
    await runExclusive(ctx, msg.conversationId, async () => {
      await showTabPage(ctx);
      await runUserTurn(ctx, msg.conversationId, {
        content: last.content,
        ...ctx.turns.lastGrounding(msg.conversationId),
      });
    });
  },
);

const handleQueueEnqueue = onConversation(
  MESSAGE_TYPES.QUEUE_ENQUEUE,
  (_s, msg, ctx) => {
    noteAsker(ctx, msg.conversationId);
    queueFollowUp(ctx, msg.conversationId, msg.item);
    void ensureDraining(ctx, msg.conversationId);
  },
);

const handleQueueCancel = onConversation(
  MESSAGE_TYPES.QUEUE_CANCEL,
  (_s, msg, ctx) => {
    ctx.pendingQueue.cancel(msg.conversationId, msg.id);
    broadcastQueueState(ctx, msg.conversationId);
  },
);

const handleQueueUpdate = onConversation(
  MESSAGE_TYPES.QUEUE_UPDATE,
  (_s, msg, ctx) => {
    const { conversationId, id, content } = msg;
    if (ctx.pendingQueue.update(conversationId, id, content) === "full") {
      refuseFollowUp(ctx, conversationId, content);
    }
    broadcastQueueState(ctx, msg.conversationId);
  },
);

const handleQueueMove = onConversation(
  MESSAGE_TYPES.QUEUE_MOVE,
  (_s, msg, ctx) => {
    ctx.pendingQueue.move(msg.conversationId, msg.id, msg.toIndex);
    broadcastQueueState(ctx, msg.conversationId);
  },
);

const handleQueueClear = onConversation(
  MESSAGE_TYPES.QUEUE_CLEAR,
  (_s, msg, ctx) => {
    ctx.pendingQueue.clear(msg.conversationId);
    broadcastQueueState(ctx, msg.conversationId);
  },
);

const handlePermissionResponse = onConversation(
  MESSAGE_TYPES.PERMISSION_RESPONSE,
  (_s, msg, ctx) => {
    ctx.permissionBus.resolvePermission({
      requestId: msg.requestId,
      decision: msg.decision,
      rule: msg.rule,
      feedback: msg.feedback,
      actor: ctx.actor?.name,
      answeredBy: ctx.actor?.userId,
      mayAnswerAny: mayRunBuilder(accessScope(ctx)),
      confirmText: msg.confirmText,
    });
  },
);

/** An unknown rule id means the chat's list is stale, so the real one is sent. */
const handleRevokeRule = onConversation(
  MESSAGE_TYPES.REVOKE_RULE,
  (_s, msg, ctx) => {
    if (ctx.permissionBus.revokeRule(msg.conversationId, msg.ruleId)) return;
    sendRulesState(ctx, msg.conversationId);
  },
);

const handleQuestionResponse = onConversation(
  MESSAGE_TYPES.QUESTION_RESPONSE,
  (_s, msg, ctx) => {
    ctx.questionBus.resolveQuestion(msg.requestId, {
      answers: msg.answers,
      skipped: msg.skipped ?? [],
    });
  },
);

/**
 * Unblock any tool the turn is paused on (awaiting permission or an answer),
 * then signal the provider to wind the turn down; both are needed so the run
 * can settle. No auto-fix turn follows a turn the user stopped.
 */
const handleInterruptTurn = onConversation(
  MESSAGE_TYPES.INTERRUPT_TURN,
  (_s, msg, ctx) => {
    ctx.turns.stopAutoFix(msg.conversationId);
    interruptConversation(ctx, msg.conversationId);
  },
);

const handleStopAutoFix = onConversation(
  MESSAGE_TYPES.STOP_AUTOFIX,
  (_s, msg, ctx) => {
    ctx.turns.stopAutoFix(msg.conversationId);
    if (ctx.turns.get(msg.conversationId)?.isAutoFix !== true) return;
    interruptConversation(ctx, msg.conversationId);
  },
);

const handleSetConversationMode = onConversation(
  MESSAGE_TYPES.SET_CONVERSATION_MODE,
  (_s, msg, ctx) => {
    ctx.conversationModes.update(msg.conversationId, {
      mode: msg.mode,
      generationMode: msg.generationMode,
      assistant: msg.assistant,
    });
  },
);

const handleHostStateUpdate = on(
  MESSAGE_TYPES.HOST_STATE_UPDATE,
  async (_s, msg, ctx) => {
    ctx.tabPage = msg.currentPage;
    await ctx.hostState.setCurrentPage(viewerOf(ctx), msg.currentPage);
  },
);

const handleHostNavigationComplete = on(
  MESSAGE_TYPES.HOST_NAVIGATION_COMPLETE,
  (_s, msg, ctx) => {
    ctx.navigationCompleter.complete(
      viewerOf(ctx),
      msg.path,
      msg.blocksWithinMs === undefined
        ? {}
        : { blocksWithinMs: msg.blocksWithinMs },
    );
  },
);

const handleHostPageBlocks = on(
  MESSAGE_TYPES.HOST_PAGE_BLOCKS,
  (_s, msg, ctx) => {
    ctx.navigationCompleter.completeBlocks(viewerOf(ctx), msg.path, {
      status: msg.status,
      checked: msg.checked,
      blocks: msg.blocks,
    });
  },
);

const handleListConversations = on(
  MESSAGE_TYPES.LIST_CONVERSATIONS,
  (socket, _msg, ctx) => {
    send(socket, buildConversationListEvent(ctx, viewerOf(ctx)));
  },
);

const handleDeleteConversation = onConversation(
  MESSAGE_TYPES.DELETE_CONVERSATION,
  (socket, msg, ctx) => {
    void forgetConversation(ctx, msg.conversationId);
    send(socket, buildConversationListEvent(ctx, viewerOf(ctx)));
    broadcastConversationList(ctx);
  },
);

export interface SettingsApplyDeps {
  settingsStore: SettingsStore;
  hostProjectRoot: string;
  runner: AgentRunner;
  chatSocketRegistry: ChatSocketRegistry;
}

/**
 * Single source of truth for applying a settings change, whether it arrives over
 * the chat WS (mode bar) or the HTTP API (Settings admin page). Always
 * broadcasts the new settings to every connected chat so both stay in sync. The
 * runner is handed what the store holds afterwards, so a key the production
 * profile locks never reaches it changed.
 */
export function applySettings(
  deps: SettingsApplyDeps,
  next: AppSettings,
): void {
  deps.settingsStore.set(next);
  deps.runner.applySettings(deps.settingsStore.get());
  deps.chatSocketRegistry.broadcast(buildSettingsUpdateEvent(deps));
}

/** Merges a partial settings change over what is stored, then applies it. */
function applySettingsPatch(
  deps: SettingsApplyDeps,
  patch: SettingsPatchType,
): AppSettings {
  const next = mergeSettings(deps.settingsStore.get(), patch);
  applySettings(deps, next);
  return deps.settingsStore.get();
}

const handleSetSettings = on(MESSAGE_TYPES.SET_SETTINGS, (_s, msg, ctx) => {
  const { type: _type, ...patch } = msg;
  applySettingsPatch(ctx, patch);
});

const handleReloadHoldApplied = on(
  MESSAGE_TYPES.RELOAD_HOLD_APPLIED,
  (socket, msg, ctx) => {
    if (ctx.reloadHold.isHost(socket)) ctx.reloadHold.applied(msg.seq);
  },
);

/**
 * Why the connection may not act on the change set, or null when it may: the
 * refusal of the conversation the message names (see `refusalOf`), else, when
 * the set was recorded on a conversation refused to it, the answer to an
 * unknown set, so the sender cannot tell another conversation's set from none.
 */
function changeSetRefusalOf(
  ctx: ConnectionContext,
  msg: ChangeSetActionMsgType,
): string | null {
  const named =
    msg.conversationId === undefined
      ? null
      : refusalOf(ctx, msg.conversationId);
  if (named !== null) return named;
  const recordedOn = ctx.checkpoints.get(msg.changeSetId)?.conversationId;
  return recordedOn !== undefined && refusalOf(ctx, recordedOn) !== null
    ? UNKNOWN_CHANGE_SET_MESSAGE
    : null;
}

const handleChangeSet = on(
  MESSAGE_TYPES.CHANGE_SET_ACTION,
  async (socket, msg, ctx) => {
    const refusal = changeSetRefusalOf(ctx, msg);
    if (refusal !== null) {
      send(socket, {
        type: EVENT_TYPES.RUN_ERROR,
        conversationId: msg.conversationId ?? "",
        error: refusal,
        changeSetId: msg.changeSetId,
      });
      return;
    }
    await handleChangeSetAction(ctx, msg, {
      actor: ctx.actor ?? undefined,
      mayUse: (conversationId) => refusalOf(ctx, conversationId) === null,
    }).catch((err: unknown) => {
      logFailure(
        "change set action failed",
        err instanceof Error ? err.message : String(err),
      );
      send(socket, {
        type: EVENT_TYPES.RUN_ERROR,
        conversationId: msg.conversationId ?? "",
        error: err instanceof Error ? err.message : String(err),
        changeSetId: msg.changeSetId,
      });
    });
  },
);

const MESSAGE_HANDLERS = {
  [MESSAGE_TYPES.HELLO]: handleHello,
  [MESSAGE_TYPES.ECHO]: handleEcho,
  [MESSAGE_TYPES.ACTOR]: handleActor,
  [MESSAGE_TYPES.MEMBER_TOKEN]: handleMemberToken,
  [MESSAGE_TYPES.MEMBER_AI_CREDENTIAL]: handleMemberAiCredential,
  [MESSAGE_TYPES.USER_MESSAGE]: runUserMessage,
  [MESSAGE_TYPES.RETRY_TURN]: handleRetryTurn,
  [MESSAGE_TYPES.PERMISSION_RESPONSE]: handlePermissionResponse,
  [MESSAGE_TYPES.REVOKE_RULE]: handleRevokeRule,
  [MESSAGE_TYPES.QUESTION_RESPONSE]: handleQuestionResponse,
  [MESSAGE_TYPES.INTERRUPT_TURN]: handleInterruptTurn,
  [MESSAGE_TYPES.STOP_AUTOFIX]: handleStopAutoFix,
  [MESSAGE_TYPES.SET_CONVERSATION_MODE]: handleSetConversationMode,
  [MESSAGE_TYPES.HOST_STATE_UPDATE]: handleHostStateUpdate,
  [MESSAGE_TYPES.HOST_NAVIGATION_COMPLETE]: handleHostNavigationComplete,
  [MESSAGE_TYPES.HOST_PAGE_BLOCKS]: handleHostPageBlocks,
  [MESSAGE_TYPES.LIST_CONVERSATIONS]: handleListConversations,
  [MESSAGE_TYPES.DELETE_CONVERSATION]: handleDeleteConversation,
  [MESSAGE_TYPES.SET_SETTINGS]: handleSetSettings,
  [MESSAGE_TYPES.QUEUE_ENQUEUE]: handleQueueEnqueue,
  [MESSAGE_TYPES.QUEUE_CANCEL]: handleQueueCancel,
  [MESSAGE_TYPES.QUEUE_UPDATE]: handleQueueUpdate,
  [MESSAGE_TYPES.QUEUE_MOVE]: handleQueueMove,
  [MESSAGE_TYPES.QUEUE_CLEAR]: handleQueueClear,
  [MESSAGE_TYPES.CHANGE_SET_ACTION]: handleChangeSet,
  [MESSAGE_TYPES.RELOAD_HOLD_APPLIED]: handleReloadHoldApplied,
} satisfies Partial<Record<AnyClientMessageType["type"], ClientMessageHandler>>;

function parseMessage(raw: string): AnyClientMessageType | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    const result = AnyClientMessage.safeParse(parsed);
    if (!result.success) return null;
    return result.data;
  } catch {
    return null;
  }
}

export function dispatchMessage(
  socket: WebSocket,
  raw: string,
  ctx: ConnectionContext,
): void {
  const msg = parseMessage(raw);
  if (msg === null) {
    console.warn(`${WS_LOG_PREFIX} invalid message`);
    return;
  }
  if (!mayHandle(accessScope(ctx), msg)) {
    console.warn(`${WS_LOG_PREFIX} refused ${msg.type}`);
    return;
  }
  const handler = MESSAGE_HANDLERS[msg.type];
  if (handler === undefined) return;
  void handler(socket, msg, ctx);
}
