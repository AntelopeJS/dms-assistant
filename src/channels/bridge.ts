import { randomUUID } from "node:crypto";
import WebSocket from "ws";
import { z } from "zod";
import type { MemberCredentials } from "../assistant/member-token";
import type { AssistantRights } from "../assistant/permission";
import {
  ACTOR_FRAME_TYPE,
  BRIDGE_CLOSE_CODE,
  CHANNEL_EVENTS,
  MEMBER_AI_CREDENTIAL_FRAME_TYPE,
  MEMBER_TOKEN_FRAME_TYPE,
} from "../constants/channels";
import { rawDataToText } from "../lifecycle/raw-data";
import { type CredentialRelay, relayCredentials } from "./credential-relay";
import { type RightsSource, watchRights } from "./rights-watch";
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

/** Who a bridge acts for: the signed-in user the sidecar records. */
export interface ChannelActor extends AssistantRights {
  userId: string;
  /** Display name stamped on what the user asks for and undoes. */
  name: string;
  tenantId: string;
}

const TypedFrameSchema = z.object({ type: z.unknown() });
const BackendFrameTypeSchema = z.enum(BACKEND_FRAME_TYPES);

/** The sidecar socket behind one browser stream: what a posted message is addressed to. */
export interface ChannelBridge {
  id: string;
  actor: ChannelActor;
  /**
   * Holds the bridge to what its user may do now, nothing when they may no
   * longer chat. When that is not what it was opened with, tells the sidecar,
   * ends the stream and returns false: the next stream opens with the new rights.
   */
  confirmRights: (rights: AssistantRights | undefined) => boolean;
  /** Writes one client message to the sidecar; false once the socket is gone. */
  forward: (message: Buffer) => Promise<boolean>;
  /** Ends the stream and closes its socket. */
  close: () => void;
}

export interface BridgeOptions {
  actor: ChannelActor;
  /** The member tokens the stream's Analyst turns read data with; none, no token is sent. */
  credentials?: MemberCredentials;
  /** Where the user's rights are read again while the stream is open. */
  rights: RightsSource;
  socket: WebSocket;
  stream: SseStream;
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

function actorFrame(actor: ChannelActor): string {
  return JSON.stringify({
    type: ACTOR_FRAME_TYPE,
    userId: actor.userId,
    name: actor.name,
    tenantId: actor.tenantId,
    isOwner: actor.isOwner,
    modes: actor.modes,
  });
}

const NO_RIGHTS: AssistantRights = { isOwner: false, modes: [] };

function haveSameRights(a: AssistantRights, b: AssistantRights): boolean {
  return (
    a.isOwner === b.isOwner &&
    a.modes.length === b.modes.length &&
    a.modes.every((mode) => b.modes.includes(mode))
  );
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
 * They also end when the user's rights are no longer those they were opened with.
 */
export function openBridge(options: BridgeOptions): ChannelBridge {
  const { socket, stream } = options;
  const { actor } = options;
  const credentials = relayCredentials(socket, options.credentials);
  let isOpen = true;
  let stopWatching = (): void => undefined;
  function teardown(): void {
    if (!isOpen) return;
    isOpen = false;
    stopWatching();
    credentials.close();
    stream.close();
    socket.close(BRIDGE_CLOSE_CODE);
    options.onClosed(bridge);
  }
  const bridge: ChannelBridge = {
    id: randomUUID(),
    actor,
    confirmRights: (rights = NO_RIGHTS) => {
      if (haveSameRights(actor, rights)) return true;
      if (isOpen) socket.send(actorFrame({ ...actor, ...rights }));
      teardown();
      return false;
    },
    forward: async (message) => {
      if (isBackendFrame(message)) return true;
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
  socket.send(actorFrame(actor));
  credentials.start();
  if (!stream.isClosed()) stopWatching = watchRights(bridge, options.rights);
  stream.send(
    CHANNEL_EVENTS.READY,
    JSON.stringify({ connectionId: bridge.id }),
  );
  socket.resume();
  return bridge;
}
