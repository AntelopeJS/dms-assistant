import { MESSAGE_TYPES } from "../protocol/messages.js";
import type { Actor } from "./access.js";
import { broadcastQueueState } from "./conversation-runs.js";
import { on } from "./message-gate.js";
import { interruptConversation } from "./permission-events.js";
import type { SidecarServices } from "./services.js";
import { renewTurnCredentials } from "./turn-credentials.js";

function hasLostMode(before: Actor, now: Actor): boolean {
  return before.modes.some((mode) => !now.modes.includes(mode));
}

/**
 * Stops the turns the user asked for in the tenant and drops the follow-ups
 * they queued. What they ask from now on runs with `actor`'s rights.
 */
function stopWorkOf(services: SidecarServices, actor: Actor): void {
  const asked = [...services.turnActors].filter(
    ([, asker]) =>
      asker.userId === actor.userId && asker.tenantId === actor.tenantId,
  );
  for (const [conversationId] of asked) {
    services.turnActors.set(conversationId, actor);
    services.pendingQueue.clear(conversationId);
    broadcastQueueState(services, conversationId);
    if (!services.turns.isRunning(conversationId)) continue;
    services.turns.stopAutoFix(conversationId);
    interruptConversation(services, conversationId);
  }
}

/**
 * The backend names the socket's signed-in user: whom its turns run as. It
 * names them again when their rights change, before it closes the socket: a
 * user who lost a mode has their running and queued work stopped.
 */
export const handleActor = on(MESSAGE_TYPES.ACTOR, (socket, msg, ctx) => {
  const { type: _type, ...actor } = msg;
  if (ctx.actor !== null && hasLostMode(ctx.actor, actor)) {
    stopWorkOf(ctx, actor);
  }
  ctx.actor = actor;
  ctx.viewers.set(socket, msg.userId);
});

/**
 * The backend hands the socket the member token its user reads data with. The
 * first one also learns whether the DMS serves the user its action tools, so
 * the chat says so before any turn.
 */
export const handleMemberToken = on(
  MESSAGE_TYPES.MEMBER_TOKEN,
  (_socket, msg, ctx) => {
    const isFirst = ctx.credential.token === undefined;
    ctx.credential.receive(msg.token, msg.scope);
    if (!isFirst) return;
    renewTurnCredentials(ctx);
    void ctx.dataToolMirrors.canAct(msg.token).then((canAct) => {
      if (canAct !== undefined) ctx.credential.noteCanAct(canAct);
    });
  },
);

/**
 * The backend hands the socket the credential its user runs turns on, or
 * `null` when they linked none. A member-mode turn reads it as it starts.
 */
export const handleMemberAiCredential = on(
  MESSAGE_TYPES.MEMBER_AI_CREDENTIAL,
  (_socket, msg, ctx) => {
    ctx.credential.receiveAiCredential(msg.credential);
    renewTurnCredentials(ctx);
  },
);
