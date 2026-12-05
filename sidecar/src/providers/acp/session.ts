import { z } from "zod";
import {
  ACP_CLIENT_CAPABILITIES,
  ACP_CLIENT_INFO,
  ACP_HANDSHAKE_TIMEOUT_MS,
  ACP_INITIALIZE_METHOD,
  ACP_LOG_PREFIX,
  ACP_PROTOCOL_MISMATCH_MESSAGE,
  ACP_PROTOCOL_VERSION,
  ACP_SESSION_CLOSE_METHOD,
  ACP_SESSION_LOAD_METHOD,
  ACP_SESSION_NEW_METHOD,
  ACP_SESSION_RESUME_METHOD,
  ACP_SESSION_RESUME_FAILED_MESSAGE,
} from "../../constants/acp.js";
import type { JsonRpcClient, JsonRpcRequestOptions } from "../json-rpc.js";
import {
  type AgentCapabilities,
  capabilitiesOf,
  initializeResultSchema,
  modelOf,
  type SessionOpened,
  sessionOpenedSchema,
} from "./schemas.js";
import { isAuthRequired } from "./sign-in.js";

/** Bounded because these requests run before the session, and its idle timeout, exists. */
const HANDSHAKE: JsonRpcRequestOptions = {
  timeoutMs: ACP_HANDSHAKE_TIMEOUT_MS,
};

/** An MCP server an agent is asked to start, over stdio or HTTP, as `session/new` takes it. */
export type AcpMcpServer =
  | {
      name: string;
      command: string;
      args: string[];
      env: { name: string; value: string }[];
    }
  | {
      type: "http";
      name: string;
      url: string;
      headers: { name: string; value: string }[];
    };

export interface OpenSessionInput {
  /** What the agent is called in a log line and a failure. */
  label: string;
  cwd: string;
  mcpServers: AcpMcpServer[];
  /** The session the conversation had, which a later sidecar resumes. */
  savedSessionId?: string;
}

export interface OpenedSession {
  sessionId: string;
  /** The model the agent says the session runs on, when it says. */
  model: string | undefined;
}

/**
 * The opening of every agent connection: `initialize`, with the capabilities
 * the sidecar offers. An agent that speaks another version of the protocol is
 * refused here, with a message that says so.
 */
export async function initializeAgent(
  client: JsonRpcClient,
  label: string,
): Promise<AgentCapabilities> {
  const result = await client.requestDecoded(
    initializeResultSchema,
    ACP_INITIALIZE_METHOD,
    {
      protocolVersion: ACP_PROTOCOL_VERSION,
      clientCapabilities: ACP_CLIENT_CAPABILITIES,
      clientInfo: ACP_CLIENT_INFO,
    },
    HANDSHAKE,
  );
  if (result.protocolVersion !== ACP_PROTOCOL_VERSION) {
    throw new Error(`${label} ${ACP_PROTOCOL_MISMATCH_MESSAGE}`);
  }
  return capabilitiesOf(result);
}

async function startSession(
  client: JsonRpcClient,
  input: OpenSessionInput,
): Promise<OpenedSession> {
  const opened = await client.requestDecoded(
    sessionOpenedSchema.extend({ sessionId: z.string() }),
    ACP_SESSION_NEW_METHOD,
    { cwd: input.cwd, mcpServers: input.mcpServers },
    HANDSHAKE,
  );
  return { sessionId: opened.sessionId, model: modelOf(opened) };
}

/** What a resumed session reports: the agent answers with no id, the one asked for stays. */
function resumedSession(sessionId: string, opened: SessionOpened) {
  return { sessionId, model: modelOf(opened) };
}

/**
 * Reopens the conversation's saved session, by `session/load` when the agent
 * declares it, else `session/resume`. Resolves undefined when the agent cannot,
 * or fails to: the caller starts a new session. A sign-in failure is not
 * that, and rejects.
 */
async function reopenSession(
  client: JsonRpcClient,
  capabilities: AgentCapabilities,
  input: OpenSessionInput & { savedSessionId: string },
): Promise<OpenedSession | undefined> {
  const method = capabilities.loadSession
    ? ACP_SESSION_LOAD_METHOD
    : capabilities.resume
      ? ACP_SESSION_RESUME_METHOD
      : undefined;
  if (method === undefined) return undefined;
  try {
    const opened = await client.requestDecoded(
      sessionOpenedSchema,
      method,
      {
        sessionId: input.savedSessionId,
        cwd: input.cwd,
        mcpServers: input.mcpServers,
      },
      HANDSHAKE,
    );
    return resumedSession(input.savedSessionId, opened);
  } catch (error) {
    if (!(error instanceof Error) || isAuthRequired(error)) throw error;
    console.warn(
      `${ACP_LOG_PREFIX} ${ACP_SESSION_RESUME_FAILED_MESSAGE} ${error.message}`,
    );
    return undefined;
  }
}

/**
 * Opens the conversation's session: the saved one when there is one and the
 * agent can reopen it, a new one otherwise. The agent replays the history of
 * a reopened session as `session/update`s, which the caller must not take for
 * a turn; the notifications that arrive before this resolves are not one.
 */
export async function openAgentSession(
  client: JsonRpcClient,
  capabilities: AgentCapabilities,
  input: OpenSessionInput,
): Promise<OpenedSession> {
  if (input.savedSessionId !== undefined) {
    const reopened = await reopenSession(client, capabilities, {
      ...input,
      savedSessionId: input.savedSessionId,
    });
    if (reopened !== undefined) return reopened;
  }
  return startSession(client, input);
}

/**
 * Closes a session the agent keeps nothing of afterwards, such as the one a
 * sign-in check opens. Resolves whether or not the agent accepts, since the
 * process stops right after.
 */
export async function closeAgentSession(
  client: JsonRpcClient,
  sessionId: string,
): Promise<void> {
  await client
    .request(ACP_SESSION_CLOSE_METHOD, { sessionId }, HANDSHAKE)
    .catch(() => undefined);
}
