import {
  HTTPResult,
  type RequestContext,
  StreamBody,
} from "@antelopejs/interface-api";
import {
  CHANNEL_MESSAGE_MAX_BYTES,
  CHANNEL_PENDING_MESSAGES_MAX_BYTES,
  CHANNEL_STATUS,
  CHANNEL_USER_PENDING_MESSAGES_MAX_BYTES,
} from "../constants/channels";

const CONTENT_LENGTH_HEADER = "content-length";
const MESSAGE_TOO_LARGE = { error: "message_too_large" };
const TOO_MANY_MESSAGES = { error: "too_many_messages" };

const heldByUser = new Map<string, number>();

function heldByEveryone(): number {
  let total = 0;
  for (const bytes of heldByUser.values()) total += bytes;
  return total;
}

function assertMessageSize(bytes: number): void {
  if (bytes > CHANNEL_MESSAGE_MAX_BYTES) {
    throw new HTTPResult(CHANNEL_STATUS.PAYLOAD_TOO_LARGE, MESSAGE_TOO_LARGE);
  }
}

function assertRoomFor(userId: string, bytes: number): void {
  const held = heldByUser.get(userId) ?? 0;
  if (
    held + bytes > CHANNEL_USER_PENDING_MESSAGES_MAX_BYTES ||
    heldByEveryone() + bytes > CHANNEL_PENDING_MESSAGES_MAX_BYTES
  ) {
    throw new HTTPResult(CHANNEL_STATUS.TOO_MANY_REQUESTS, TOO_MANY_MESSAGES);
  }
}

function hold(userId: string, bytes: number): void {
  assertRoomFor(userId, bytes);
  heldByUser.set(userId, (heldByUser.get(userId) ?? 0) + bytes);
}

function release(userId: string, bytes: number): void {
  const left = (heldByUser.get(userId) ?? 0) - bytes;
  if (left > 0) heldByUser.set(userId, left);
  else heldByUser.delete(userId);
}

function declaredBytes(context: RequestContext): number {
  return Number(context.rawRequest.headers[CONTENT_LENGTH_HEADER] ?? 0);
}

/**
 * Reads a posted message and hands it to `deliver`, its bytes counted against
 * the user's share and the shared budget from their arrival until `deliver`
 * settles. Call it from the handler, once the user is known: the API starts
 * every parameter provider of a route together, so a body parameter reads
 * before the authentication answers.
 *
 * @throws HTTPResult 413 past the largest message, 429 past either budget
 */
export async function withPostedMessage<T>(
  context: RequestContext,
  userId: string,
  deliver: (message: Buffer) => Promise<T>,
): Promise<T> {
  const declared = declaredBytes(context);
  assertMessageSize(declared);
  assertRoomFor(userId, declared);
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    for await (const chunk of StreamBody(context)) {
      assertMessageSize(bytes + chunk.length);
      hold(userId, chunk.length);
      bytes += chunk.length;
      chunks.push(chunk);
    }
    return await deliver(Buffer.concat(chunks, bytes));
  } finally {
    release(userId, bytes);
  }
}
