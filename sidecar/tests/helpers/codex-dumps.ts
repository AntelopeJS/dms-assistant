import type {
  JsonRpcNotification,
  JsonRpcServerRequest,
} from "../../src/providers/json-rpc.js";
import { readCodexInbound } from "./tool-call-fixtures.js";

/**
 * The server-to-client notifications of a recorded session. A frame carrying
 * both an id and a method is an approval request, which the permission layer
 * owns, so it never reaches the adapter.
 */
export function readNotifications(name: string): JsonRpcNotification[] {
  return readCodexInbound(name).flatMap((frame): JsonRpcNotification[] =>
    frame.id === undefined
      ? [{ method: frame.method, params: frame.params }]
      : [],
  );
}

/** The first server request of a recorded session that calls `method`, as the app-server sent it. */
export function readServerRequest(
  name: string,
  method: string,
): JsonRpcServerRequest {
  const match = readCodexInbound(name).find(
    (frame) => frame.method === method && frame.id !== undefined,
  );
  if (match?.id !== undefined) {
    return { id: match.id, method, params: match.params };
  }
  throw new Error(`${name} records no ${method} server request`);
}
