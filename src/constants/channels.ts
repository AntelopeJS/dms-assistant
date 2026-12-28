import { SIDECAR_UNAVAILABLE_STATUS } from "./sidecar";

/** Base of the routes the browser reaches the sidecar through. */
export const CHANNEL_ROUTE_PREFIX = "/ai/channel";
export const CHANNEL_EVENTS_ROUTE = "/events";
export const CHANNEL_MESSAGES_ROUTE = "/:connectionId/messages";
export const CONNECTION_ID_PARAM = "connectionId";

/**
 * The sidecar's one WebSocket endpoint. Each tab's stream is bridged to a
 * single socket there, which the dashboard identifies as the host and as the
 * chat: browsers keep at most six HTTP/1.1 connections per origin, and every
 * dashboard tab already holds two long-lived ones for the DMS itself.
 */
export const SIDECAR_SOCKET_PATH = "/ws";

export const CHANNEL_EVENTS = {
  READY: "ready",
  /** A sidecar frame, relayed unparsed under the stream's default event name. */
  FRAME: "message",
  SIDECAR_DOWN: "sidecar_down",
} as const;

export const SSE_CONTENT_TYPE = "text/event-stream";
export const SSE_OK_STATUS = 200;
export const SSE_KEEPALIVE_INTERVAL_MS = 15_000;
export const SSE_KEEPALIVE_FRAME = ": keepalive\n\n";
export const SSE_HEADERS = {
  "Cache-Control": "no-store, no-transform",
  "X-Accel-Buffering": "no",
  Connection: "keep-alive",
} satisfies Readonly<Record<string, string>>;

/**
 * Mirror of the sidecar's WebSocket frame cap (sidecar/src/constants/attachments.ts):
 * a message carries up to ten 25 MiB attachments base64-encoded, about 335 MiB.
 * Posted messages and relayed frames are held to the same ceiling.
 */
export const CHANNEL_MESSAGE_MAX_BYTES = 384 * 1024 * 1024;

/** Sidecar sockets one user may hold open at once: one per stream, eight tabs. */
export const CHANNEL_MAX_SOCKETS_PER_USER = 8;

/**
 * Bytes of posted messages held in memory at once, across every user. A message
 * counts as its bytes arrive, until it reached the sidecar. One whose
 * Content-Length does not fit in what is left is refused before it is read.
 */
export const CHANNEL_PENDING_MESSAGES_MAX_BYTES = 2 * CHANNEL_MESSAGE_MAX_BYTES;

/** The half of those bytes one user may hold: one message of the largest size. */
export const CHANNEL_USER_PENDING_MESSAGES_MAX_BYTES =
  CHANNEL_PENDING_MESSAGES_MAX_BYTES / 2;

export const CHANNEL_STATUS = {
  ACCEPTED: 204,
  NOT_FOUND: 404,
  PAYLOAD_TOO_LARGE: 413,
  TOO_MANY_REQUESTS: 429,
  SERVICE_UNAVAILABLE: SIDECAR_UNAVAILABLE_STATUS,
} as const;

/** How often an open stream's user is checked to still hold the rights it was opened with. */
export const CHANNEL_RIGHTS_CHECK_INTERVAL_MS = 30_000;

/** Close code sent to the sidecar when the browser side of a bridge goes away. */
export const BRIDGE_CLOSE_CODE = 1001;

/** The frame naming the signed-in user, which only the backend may send the sidecar. */
export const ACTOR_FRAME_TYPE = "actor";
/** The frame handing the sidecar a member token, which only the backend may send. */
export const MEMBER_TOKEN_FRAME_TYPE = "member_token";
/**
 * The frame handing the sidecar the member's own agent credential, or `null`
 * when they linked none, which only the backend may send.
 */
export const MEMBER_AI_CREDENTIAL_FRAME_TYPE = "member_ai_credential";
/**
 * The frame the sidecar asks the backend with for member tokens of another
 * scope, which the bridge consumes and never forwards to the browser.
 */
export const MEMBER_TOKEN_REQUEST_FRAME_TYPE = "member_token_request";
/** The browser frames that start a turn: each gets a fresh member token first. */
export const TURN_START_FRAME_TYPES = ["user_message", "retry_turn"] as const;

/** Where the sidecar tells whether any conversation has a turn running or waiting. */
export const SIDECAR_BUSY_PATH = "/busy";
export const CHANNEL_DRAIN_POLL_INTERVAL_MS = 100;
/** How long the core waits for the modules to drain before it stops them. */
export const CHANNEL_DRAIN_TIMEOUT_MS = 5_000;
