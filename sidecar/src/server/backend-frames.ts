import { MESSAGE_TYPES } from "../protocol/messages.js";
import { maxScopeOf } from "./access.js";
import { on } from "./message-gate.js";

/** The backend names the socket's signed-in user: whom its turns run as. */
export const handleActor = on(MESSAGE_TYPES.ACTOR, (socket, msg, ctx) => {
  const { type: _type, ...actor } = msg;
  ctx.actor = actor;
  ctx.viewers.set(socket, msg.userId);
});

/**
 * The backend hands the socket the member token its user reads data with. The
 * first one also learns whether the DMS serves the user its action tools, so
 * the chat says so before any turn; an actor whose policy caps them at reading
 * is served none.
 */
export const handleMemberToken = on(
  MESSAGE_TYPES.MEMBER_TOKEN,
  (_socket, msg, ctx) => {
    const isFirst = ctx.credential.token === undefined;
    ctx.credential.receive(msg.token, msg.scope);
    if (!isFirst) return;
    if (maxScopeOf(ctx.actor) === "read") {
      ctx.credential.noteCanAct(false);
      return;
    }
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
  },
);
