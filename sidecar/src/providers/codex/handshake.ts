import {
  CODEX_CLIENT_CAPABILITIES,
  CODEX_CLIENT_NAME,
  CODEX_CLIENT_TITLE,
  CODEX_CLIENT_VERSION,
  CODEX_HANDSHAKE_TIMEOUT_MS,
  CODEX_INITIALIZE_METHOD,
  CODEX_INITIALIZED_METHOD,
} from "../../constants/codex.js";
import type { JsonRpcClient, JsonRpcRequestOptions } from "../json-rpc.js";

/**
 * Bounded because the handshake requests run before the session, and its idle
 * timeout, exists.
 */
export const HANDSHAKE: JsonRpcRequestOptions = {
  timeoutMs: CODEX_HANDSHAKE_TIMEOUT_MS,
};

function clientInfo() {
  return {
    clientInfo: {
      name: CODEX_CLIENT_NAME,
      title: CODEX_CLIENT_TITLE,
      version: CODEX_CLIENT_VERSION,
    },
    capabilities: CODEX_CLIENT_CAPABILITIES,
  };
}

/** The opening of every app-server connection: `initialize`, then `initialized`. */
export async function initializeCodexClient(
  client: JsonRpcClient,
): Promise<void> {
  await client.request(CODEX_INITIALIZE_METHOD, clientInfo(), HANDSHAKE);
  client.notify(CODEX_INITIALIZED_METHOD, {});
}
