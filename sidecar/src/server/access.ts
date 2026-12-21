import type {
  AnyClientMessageType,
  ClientHelloMsgType,
  MemberTokenScope,
  RunPolicyType,
} from "../protocol/messages.js";
import { MESSAGE_TYPES, ROLE } from "../protocol/messages.js";
import type { AssistantMode } from "../state/assistant-mode.js";

/** Who drives a connection, as the backend bridge announced it. */
export interface Actor {
  userId: string;
  name: string;
  tenantId: string;
  isOwner: boolean;
  /** The assistant modes the backend lets this user run. */
  modes: AssistantMode[];
  /** What the actor's turns may do; absent: everything the DMS lets them, with someone to answer. */
  runPolicy?: RunPolicyType;
}

/** The widest member token scope the actor's turns may hold. */
export function maxScopeOf(actor: Actor | null | undefined): MemberTokenScope {
  return actor?.runPolicy?.maxScope ?? "read-write";
}

/** Whether nobody is there to answer the actor's questions and approvals. */
export function isUnattended(actor: Actor | null | undefined): boolean {
  return actor?.runPolicy?.isUnattended === true;
}

/** What decides an actor's reach: the actor, and whether this is development. */
export interface AccessScope {
  actor: Actor | null;
  isDevelopment: boolean;
}

/**
 * Builder runs only in development, and only for an actor the backend let run
 * it. A socket no backend bridged (no actor) is the development tooling's.
 */
export function mayRunBuilder(scope: AccessScope): boolean {
  if (!scope.isDevelopment) return false;
  return scope.actor === null || scope.actor.modes.includes("builder");
}

/** What an actor who may not run Builder may send: chatting, and nothing else. */
const ANALYST_MESSAGE_TYPES: ReadonlySet<AnyClientMessageType["type"]> =
  new Set([
    MESSAGE_TYPES.HELLO,
    MESSAGE_TYPES.ECHO,
    MESSAGE_TYPES.ACTOR,
    MESSAGE_TYPES.USER_MESSAGE,
    MESSAGE_TYPES.RETRY_TURN,
    MESSAGE_TYPES.QUESTION_RESPONSE,
    MESSAGE_TYPES.PERMISSION_RESPONSE,
    MESSAGE_TYPES.INTERRUPT_TURN,
    MESSAGE_TYPES.SET_CONVERSATION_MODE,
    MESSAGE_TYPES.LIST_CONVERSATIONS,
    MESSAGE_TYPES.DELETE_CONVERSATION,
    MESSAGE_TYPES.QUEUE_ENQUEUE,
    MESSAGE_TYPES.QUEUE_CANCEL,
    MESSAGE_TYPES.QUEUE_UPDATE,
    MESSAGE_TYPES.QUEUE_MOVE,
    MESSAGE_TYPES.QUEUE_CLEAR,
  ]);

function isHostHello(msg: AnyClientMessageType): msg is ClientHelloMsgType {
  return msg.type === MESSAGE_TYPES.HELLO && msg.role === ROLE.HOST;
}

/**
 * Whether the actor may send this kind of message at all. The actor frame
 * itself always passes, as do the member token and the member's AI credential:
 * only the backend can send them, the bridge dropping any a browser sends. Settings, change sets, reload holds and the host role (the
 * browser the agent drives) are Builder's; an approval reaches the permission
 * bus, which settles one only on an answer it may take. Whether the conversation
 * a message names is theirs is the message gate's check.
 */
export function mayHandle(
  scope: AccessScope,
  msg: AnyClientMessageType,
): boolean {
  if (
    msg.type === MESSAGE_TYPES.ACTOR ||
    msg.type === MESSAGE_TYPES.MEMBER_TOKEN ||
    msg.type === MESSAGE_TYPES.MEMBER_AI_CREDENTIAL
  ) {
    return true;
  }
  if (mayRunBuilder(scope)) return true;
  if (scope.actor === null) return false;
  if (isHostHello(msg)) return false;
  if (!ANALYST_MESSAGE_TYPES.has(msg.type)) return false;
  if (msg.type === MESSAGE_TYPES.SET_CONVERSATION_MODE) {
    return msg.assistant === undefined || msg.assistant === "analyst";
  }
  return true;
}
