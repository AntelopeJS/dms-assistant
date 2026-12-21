import { randomUUID } from "node:crypto";
import WebSocket from "ws";
import { z } from "zod";
import type { MemberCredentials } from "../assistant/member-token";
import {
  ACTOR_FRAME_TYPE,
  BRIDGE_CLOSE_CODE,
  CHANNEL_EVENTS,
  MEMBER_AI_CREDENTIAL_FRAME_TYPE,
  MEMBER_TOKEN_FRAME_TYPE,
  USER_MESSAGE_FRAME_TYPE,
} from "../constants/channels";
import { rawDataToText } from "../lifecycle/raw-data";
import type { AssistantMode } from "../constants/assistant";
import type { MemberTokenScope } from "@antelopejs/interface-dms/auth";
import { type CredentialRelay, relayCredentials } from "./credential-relay";
import type { SseStream } from "./sse-stream";

const EMPTY_PAYLOAD = "{}";
/**
 * A frame can only decode to a backend type if it spells it out, or escapes
 * one of its characters: frames with neither are forwarded unparsed.
 */
const BACKEND_FRAME_TYPES = [
  ACTOR_FRAME_TYPE,
  MEMBER_TOKEN_FRAME_TYPE,
  MEMBER_AI_CREDENTIAL_FRAME_TYPE,
] as const;
const BACKEND_SPELLINGS = BACKEND_FRAME_TYPES.map((type) => Buffer.from(type));
const UNICODE_ESCAPE = Buffer.from("\\u");
/**
 * A frame can only carry an origin, or name a saved prompt, if it spells the
 * key out or escapes one of its characters: frames with neither are
 * forwarded unparsed.
 */
const ORIGIN_SPELLINGS = ["origin", "savedPromptId"].map((key) =>
  Buffer.from(key),
);

/**
 * How far an actor's turns may go: the widest member token scope, and whether
 * nobody is there to answer a question or an approval.
 */
interface RunPolicy {
  maxScope: MemberTokenScope;
  isUnattended: boolean;
}

/** The saved prompt a conversation was started from, and how it ran. */
interface PromptOrigin {
  kind: "saved" | "scheduled";
  promptId: string;
  promptName: string;
}

/** The actor's own saved prompt of an id, as the origin it stamps; none for any other id. */
export type SavedPromptResolver = (
  savedPromptId: string,
) => Promise<Omit<PromptOrigin, "kind"> | undefined>;

/** Who a bridge acts for: the signed-in user the sidecar records. */
export interface ChannelActor {
  userId: string;
  /** Display name stamped on what the user asks for and undoes. */
  name: string;
  tenantId: string;
  isOwner: boolean;
  /** The assistant modes this user may run. */
  modes: AssistantMode[];
  /** Absent for the dashboard chat: read-write at most, attended. */
  runPolicy?: RunPolicy;
}

const TypedFrameSchema = z.object({ type: z.unknown() });
const SavedPromptIdSchema = z.string();
const UserMessageFrameSchema = z.looseObject({
  type: z.literal(USER_MESSAGE_FRAME_TYPE),
  origin: z.unknown().optional(),
  savedPromptId: z.unknown().optional(),
});
const BackendFrameTypeSchema = z.enum(BACKEND_FRAME_TYPES);

/** The sidecar socket behind one browser stream: what a posted message is addressed to. */
export interface ChannelBridge {
  id: string;
  userId: string;
  /** Writes one client message to the sidecar; false once the socket is gone. */
  forward: (message: Buffer) => Promise<boolean>;
  /**
   * Writes one frame the backend built itself, origin included; false once
   * the socket is gone.
   */
  forwardFromBackend: (message: Buffer) => Promise<boolean>;
  /** Ends the stream and closes its socket. */
  close: () => void;
}

export interface BridgeOptions {
  actor: ChannelActor;
  /** The member tokens the stream's Analyst turns read data with; none, no token is sent. */
  credentials?: MemberCredentials;
  socket: WebSocket;
  stream: SseStream;
  /** Resolves the saved prompt a browser's message names; none, every such name is dropped. */
  savedPrompts?: SavedPromptResolver;
  /** Runs before anything can close the bridge, then `onClosed` exactly once. */
  onOpened: (bridge: ChannelBridge) => void;
  onClosed: (bridge: ChannelBridge) => void;
}

function mayBeBackendFrame(message: Buffer): boolean {
  return (
    BACKEND_SPELLINGS.some((spelling) => message.includes(spelling)) ||
    message.includes(UNICODE_ESCAPE)
  );
}

/**
 * Whether a browser frame claims to be a frame only the backend may send:
 * the actor frame, which the sidecar would otherwise record whoever it names,
 * a member token, which would let it read data as someone else, or a member's
 * agent credential, which would let it run turns on someone else's subscription.
 */
function isBackendFrame(message: Buffer): boolean {
  if (!mayBeBackendFrame(message)) return false;
  try {
    const frame = TypedFrameSchema.safeParse(
      JSON.parse(message.toString("utf8")),
    );
    return (
      frame.success && BackendFrameTypeSchema.safeParse(frame.data.type).success
    );
  } catch {
    return false;
  }
}

function mayCarryOrigin(message: Buffer): boolean {
  return (
    ORIGIN_SPELLINGS.some((spelling) => message.includes(spelling)) ||
    message.includes(UNICODE_ESCAPE)
  );
}

/**
 * A browser's message as the sidecar may get it: a `user_message` never
 * carries the origin the browser wrote, and the saved prompt it names becomes
 * its origin when that prompt is the actor's own. Every other frame, and a
 * message naming neither, is the same bytes.
 */
async function stampOrigin(
  message: Buffer,
  resolve: SavedPromptResolver | undefined,
): Promise<Buffer> {
  if (!mayCarryOrigin(message)) return message;
  let decoded: unknown;
  try {
    decoded = JSON.parse(message.toString("utf8"));
  } catch {
    return message;
  }
  const frame = UserMessageFrameSchema.safeParse(decoded);
  if (!frame.success) return message;
  const { origin, savedPromptId, ...rest } = frame.data;
  if (origin === undefined && savedPromptId === undefined) return message;
  const named = SavedPromptIdSchema.safeParse(savedPromptId);
  const saved =
    named.success && resolve !== undefined
      ? await resolve(named.data)
      : undefined;
  const stamped =
    saved === undefined
      ? rest
      : { ...rest, origin: { kind: "saved", ...saved } };
  return Buffer.from(JSON.stringify(stamped));
}

function actorFrame(actor: ChannelActor): string {
  const frame: ChannelActor & { type: typeof ACTOR_FRAME_TYPE } = {
    type: ACTOR_FRAME_TYPE,
    userId: actor.userId,
    name: actor.name,
    tenantId: actor.tenantId,
    isOwner: actor.isOwner,
    modes: actor.modes,
  };
  if (actor.runPolicy !== undefined) frame.runPolicy = actor.runPolicy;
  return JSON.stringify(frame);
}

function forwardTo(socket: WebSocket, message: Buffer): Promise<boolean> {
  if (socket.readyState !== WebSocket.OPEN) return Promise.resolve(false);
  if (isBackendFrame(message)) return Promise.resolve(true);
  return new Promise((resolve) => {
    socket.send(message, { binary: false }, (error) => resolve(!error));
  });
}

function relayFrames(
  socket: WebSocket,
  stream: SseStream,
  credentials: CredentialRelay,
): void {
  let isPaused = false;
  socket.on("message", (data) => {
    const frame = rawDataToText(data);
    if (credentials.fromSidecar(frame)) return;
    if (stream.send(CHANNEL_EVENTS.FRAME, frame)) return;
    if (stream.isClosed() || isPaused) return;
    isPaused = true;
    socket.pause();
    stream.onDrain(() => {
      isPaused = false;
      socket.resume();
    });
  });
}

/**
 * Bridges one browser event stream to one sidecar socket, handed over paused
 * and resumed once every listener is in place. The socket's first frame names
 * the signed-in user (the actor frame, which a browser frame cannot forge);
 * the stream's first event carries the connection id messages are posted to.
 * The stream and the socket live and die together: the browser leaving closes
 * the socket, and the socket closing sends `sidecar_down` then ends the stream.
 */
export function openBridge(options: BridgeOptions): ChannelBridge {
  const { socket, stream } = options;
  const credentials = relayCredentials(socket, options.credentials);
  let isOpen = true;
  function teardown(): void {
    if (!isOpen) return;
    isOpen = false;
    credentials.close();
    stream.close();
    socket.close(BRIDGE_CLOSE_CODE);
    options.onClosed(bridge);
  }
  const bridge: ChannelBridge = {
    id: randomUUID(),
    userId: options.actor.userId,
    forward: async (message) => {
      if (isBackendFrame(message)) return true;
      const stamped = await stampOrigin(message, options.savedPrompts);
      await credentials.beforeForward(stamped);
      return forwardTo(socket, stamped);
    },
    forwardFromBackend: async (message) => {
      await credentials.beforeForward(message);
      return forwardTo(socket, message);
    },
    close: teardown,
  };
  options.onOpened(bridge);
  socket.on("error", () => undefined);
  socket.once("close", () => {
    if (!isOpen) return;
    stream.send(CHANNEL_EVENTS.SIDECAR_DOWN, EMPTY_PAYLOAD);
    teardown();
  });
  stream.onClose(teardown);
  relayFrames(socket, stream, credentials);
  socket.send(actorFrame(options.actor));
  credentials.start();
  stream.send(
    CHANNEL_EVENTS.READY,
    JSON.stringify({ connectionId: bridge.id }),
  );
  socket.resume();
  return bridge;
}
