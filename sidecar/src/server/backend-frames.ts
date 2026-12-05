import { MESSAGE_TYPES } from "../protocol/messages.js";
import { on } from "./message-gate.js";

/** The backend names the socket's signed-in user: whom its turns run as. */
export const handleActor = on(MESSAGE_TYPES.ACTOR, (socket, msg, ctx) => {
  const { type: _type, ...actor } = msg;
  ctx.actor = actor;
  ctx.viewers.set(socket, msg.userId);
});

/** The backend hands the socket the member token its user reads data with. */
export const handleMemberToken = on(
  MESSAGE_TYPES.MEMBER_TOKEN,
  (_socket, msg, ctx) => {
    ctx.credential.receive(msg.token, msg.scope);
  },
);
