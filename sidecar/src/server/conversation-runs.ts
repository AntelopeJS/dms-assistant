import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { QUEUE_FILE_NAME } from "../constants/state.js";
import { WS_LOG_PREFIX } from "../constants/ws.js";
import {
  EVENT_TYPES,
  type QueueStateEventType,
  type UserMessageEchoEventType,
} from "../protocol/events.js";
import type {
  AttachmentType,
  QueuedItemType,
  UserMessageMsgType,
} from "../protocol/messages.js";
import { truncateTitle } from "../state/conversations.js";
import type { StoredMessage } from "../state/types.js";
import type { QueuedFollowUp } from "./pending-queue.js";
import type { SocketSender } from "./host-socket-registry.js";
import type { ConnectionContext, SidecarServices } from "./services.js";
import { runTurnWithHealing } from "./turns.js";

/** Whom a socket no backend named queues for: the development tooling's. */
const UNNAMED_USER = "";

/**
 * Takes back the messages that were queued when the sidecar last stopped, and
 * keeps the queues in `stateDir` from then on.
 */
export function keepQueuesOnDisk(
  services: SidecarServices,
  stateDir: string,
): Promise<void> {
  const { conversationStore, pendingQueue } = services;
  return pendingQueue.keepIn(
    join(stateDir, QUEUE_FILE_NAME),
    (conversationId) => conversationStore.get(conversationId) !== null,
  );
}

export function buildQueueStateEvent(
  services: SidecarServices,
  conversationId: string,
): QueueStateEventType {
  return {
    type: EVENT_TYPES.QUEUE_STATE,
    conversationId,
    items: services.pendingQueue.get(conversationId).map((item) => ({
      ...item,
      attachments: toStoredAttachmentMeta(item.attachments ?? []),
    })),
  };
}

/**
 * Persist only lightweight metadata (name/type/size) for redisplay — never the
 * base64 payload, which would bloat the transcript store.
 */
function toStoredAttachmentMeta(
  attachments: readonly AttachmentType[],
): StoredMessage["attachments"] {
  if (attachments.length === 0) return undefined;
  return attachments.map((a) => ({
    name: a.name,
    mimeType: a.mimeType,
    size: a.size,
  }));
}

export function persistUserMessage(
  ctx: SidecarServices,
  conversationId: string,
  item: Pick<QueuedItemType, "content" | "attachments">,
): void {
  ctx.conversationStore.appendMessage(conversationId, {
    role: "user",
    content: item.content,
    attachments: toStoredAttachmentMeta(item.attachments ?? []),
    timestampMs: Date.now(),
  });
}

export function runUserTurn(
  services: SidecarServices,
  conversationId: string,
  item: Pick<
    QueuedItemType,
    "content" | "attachments" | "includePageContext" | "focusBlock"
  >,
): Promise<void> {
  return runTurnWithHealing(services, {
    conversationId,
    content: item.content,
    request: item.content,
    attachments: item.attachments,
    isAutoFix: false,
    includePageContext: item.includePageContext,
    focusBlock: item.focusBlock,
  });
}

/** Shows a message whose turn starts to every tab on the conversation but `shownBy`. */
export function sendUserEcho(
  ctx: SidecarServices,
  conversationId: string,
  item: Pick<QueuedItemType, "content" | "attachments">,
  shownBy?: SocketSender,
): void {
  const event: UserMessageEchoEventType = {
    type: EVENT_TYPES.USER_MESSAGE_ECHO,
    conversationId,
    content: item.content,
    attachments: toStoredAttachmentMeta(item.attachments ?? []),
    timestampMs: Date.now(),
  };
  ctx.chatSocketRegistry.send(conversationId, event, shownBy);
}

export function broadcastQueueState(
  ctx: SidecarServices,
  conversationId: string,
): void {
  ctx.chatSocketRegistry.send(
    conversationId,
    buildQueueStateEvent(ctx, conversationId),
  );
}

export function logFailure(what: string, message: string): void {
  console.warn(`${WS_LOG_PREFIX} ${what}: ${message}`);
}

/**
 * Server-owned dequeue: run queued follow-ups one at a time until the queue is
 * empty. The caller holds the per-conversation drain lock, so this is the sole
 * writer that consumes items — a client reconnect can restore the queue but can
 * never resurrect an item already dequeued here, nor run one twice. The item is
 * already removed from the queue when its turn runs, so a failure there must
 * not abort the loop: it is logged and the loop advances to the next follow-up
 * rather than stranding it and everything behind it. A sidecar that shuts down
 * starts none.
 */
async function drainConversation(
  ctx: SidecarServices,
  conversationId: string,
): Promise<void> {
  while (!ctx.turns.isClosed()) {
    const next = ctx.pendingQueue.shift(conversationId);
    if (next === null) return;
    try {
      broadcastQueueState(ctx, conversationId);
      persistUserMessage(ctx, conversationId, next);
      sendUserEcho(ctx, conversationId, next, next.shownBy);
      await runUserTurn(ctx, conversationId, next);
    } catch (err) {
      logFailure(
        "queued turn failed",
        err instanceof Error ? err.message : String(err),
      );
    }
  }
}

/**
 * Start draining if no drain is already active for this conversation. Called
 * whenever the queue may have gained work while idle (an enqueue that races a
 * finishing drain); the lock makes concurrent calls no-ops.
 */
export async function ensureDraining(
  ctx: SidecarServices,
  conversationId: string,
): Promise<void> {
  if (!ctx.pendingQueue.tryStartDrain(conversationId)) return;
  try {
    await drainConversation(ctx, conversationId);
  } catch (err) {
    logFailure(
      "drain failed",
      err instanceof Error ? err.message : String(err),
    );
  } finally {
    ctx.pendingQueue.endDrain(conversationId);
  }
}

/** Tells the conversation's chats that a follow-up, or the new text of one, was not taken. */
export function refuseFollowUp(
  ctx: SidecarServices,
  conversationId: string,
  content: string,
): void {
  ctx.chatSocketRegistry.send(conversationId, {
    type: EVENT_TYPES.NOTICE,
    conversationId,
    notice: {
      kind: "queue_full",
      summary: truncateTitle(content),
      timestampMs: Date.now(),
    },
  });
}

/**
 * Queues a follow-up for the socket's user, against whose share of the queues
 * it counts, or tells the chat it was not taken.
 */
export function queueFollowUp(
  ctx: ConnectionContext,
  conversationId: string,
  item: QueuedFollowUp,
): void {
  const userId = ctx.actor?.userId ?? UNNAMED_USER;
  if (!ctx.pendingQueue.enqueue(conversationId, item, userId)) {
    refuseFollowUp(ctx, conversationId, item.content);
  }
  broadcastQueueState(ctx, conversationId);
}

/**
 * Queues a message the chat of `sender` already shows. `attachments` is set
 * rather than spread: a queued message without any has no `attachments` key,
 * which is what the queue's readers expect.
 */
export function enqueueUserMessage(
  ctx: ConnectionContext,
  msg: UserMessageMsgType,
  sender: SocketSender,
): void {
  const queued: QueuedFollowUp = {
    id: randomUUID(),
    content: msg.content,
    shownBy: sender,
  };
  if (msg.attachments && msg.attachments.length > 0) {
    queued.attachments = msg.attachments;
  }
  if (msg.includePageContext === false) queued.includePageContext = false;
  if (msg.focusBlock !== undefined) queued.focusBlock = msg.focusBlock;
  queueFollowUp(ctx, msg.conversationId, queued);
}

/** Runs one turn under the drain lock, then whatever was queued meanwhile. */
export async function runExclusive(
  ctx: SidecarServices,
  conversationId: string,
  run: () => Promise<void>,
): Promise<void> {
  try {
    await run();
    await drainConversation(ctx, conversationId);
  } catch (err) {
    logFailure("run failed", err instanceof Error ? err.message : String(err));
  } finally {
    ctx.pendingQueue.endDrain(conversationId);
  }
}

export function lastUserMessage(
  ctx: SidecarServices,
  conversationId: string,
): StoredMessage | undefined {
  const messages = ctx.conversationStore.get(conversationId)?.messages ?? [];
  return [...messages].reverse().find((m) => m.role === "user");
}
