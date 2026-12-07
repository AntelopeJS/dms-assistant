/**
 * The Agent Client Protocol as the sidecar speaks it: protocol version 1, over
 * the agent's stdio, one JSON-RPC line per frame.
 */
export const ACP_PROTOCOL_VERSION = 1;

/** The JSON-RPC error code an agent answers `session/new` with when it has no sign-in. */
export const ACP_AUTH_REQUIRED_CODE = -32000;

export const ACP_INITIALIZE_METHOD = "initialize";
export const ACP_SESSION_NEW_METHOD = "session/new";
export const ACP_SESSION_LOAD_METHOD = "session/load";
export const ACP_SESSION_RESUME_METHOD = "session/resume";
export const ACP_SESSION_CLOSE_METHOD = "session/close";
export const ACP_SESSION_PROMPT_METHOD = "session/prompt";
export const ACP_SESSION_CANCEL_METHOD = "session/cancel";
export const ACP_SESSION_UPDATE_METHOD = "session/update";
export const ACP_REQUEST_PERMISSION_METHOD = "session/request_permission";

export const ACP_CLIENT_INFO = {
  name: "antelopejs_dms_assistant",
  title: "dms-assistant",
  version: "0.0.1",
} as const;

/**
 * The agents write files natively and run their own commands, so the client
 * offers neither: nothing relies on a client file system or terminal.
 */
export const ACP_CLIENT_CAPABILITIES = {
  fs: { readTextFile: false, writeTextFile: false },
  terminal: false,
} as const;

/** The folder of the machine folder that holds the linked homes of the agents. */
export const ACP_HOMES_DIR_NAME = "acp-homes";
/** How many hex digits of the project root's hash name its linked home. */
export const ACP_HOME_HASH_LENGTH = 16;
export const ACP_SETTINGS_FILE_NAME = "settings.json";
export const ACP_SETTINGS_FILE_MODE = 0o600;

export const ACP_LOG_PREFIX = "[dms-assistant acp]";

/**
 * Bound on the requests that run before the session, and its idle timeout,
 * exists: `initialize`, `session/new`, `session/load`. A turn is never bounded
 * here.
 */
export const ACP_HANDSHAKE_TIMEOUT_MS = 30_000;

/** Live agent processes are capped: each holds a model connection, one per conversation. */
export const ACP_MAX_LIVE_SESSIONS = 4;

export const ACP_TURN_ABORTED_MESSAGE = "the agent's turn aborted";
export const ACP_TRANSPORT_CLOSED_MESSAGE = "closed its output stream";
export const ACP_REQUEST_TIMEOUT_MESSAGE = "did not answer";
export const ACP_CHECK_FAILED_MESSAGE = "could not be checked:";
export const ACP_PROTOCOL_MISMATCH_MESSAGE =
  "speaks an Agent Client Protocol version the sidecar does not";
export const ACP_SESSION_RESUME_FAILED_MESSAGE =
  "the saved session could not be resumed, starting a new one:";
export const ACP_HTTP_MCP_UNSUPPORTED_MESSAGE =
  "does not take an HTTP MCP server, so the chat's own tools are left out";
export const ACP_UNKNOWN_REQUEST_MESSAGE =
  "answered an agent request the sidecar does not handle:";

/** Why an agent ended a prompt, as the protocol names it. */
export const ACP_STOP_REASONS = [
  "end_turn",
  "max_tokens",
  "max_turn_requests",
  "refusal",
  "cancelled",
] as const;
export type AcpStopReason = (typeof ACP_STOP_REASONS)[number];

/** Reasons a turn ends other than by finishing or by an interrupt, as the chat words them. */
export const ACP_STOP_REASON_MESSAGES: Partial<Record<AcpStopReason, string>> =
  {
    max_tokens: "reached its token limit before the answer was complete.",
    max_turn_requests:
      "reached its limit of model requests for one turn before it finished.",
    refusal: "refused to continue this turn.",
  };

/** The MCP HTTP header the chat's own tools are reached with. */
export const ACP_MCP_AUTHORIZATION_HEADER = "Authorization";
export const ACP_MCP_BEARER_PREFIX = "Bearer ";

/**
 * Mirrors MOCK_CODEX=1: every agent resolves to a stub that speaks ACP and
 * replays a per-agent transcript. Read when a process is spawned.
 */
export const MOCK_ACP_FLAG_ENV = "MOCK_ACP";
export const MOCK_ACP_FLAG_ENABLED = "1";
/** Comma-separated agents whose stub answers `session/new` with the sign-in error. */
export const MOCK_ACP_SIGNED_OUT_ENV = "MOCK_ACP_SIGNED_OUT";
/** Comma-separated agents counted as not installed. */
export const MOCK_ACP_MISSING_ENV = "MOCK_ACP_MISSING";
/** A file the stub appends every frame it receives to, one JSON line each. */
export const MOCK_ACP_TRACE_ENV = "MOCK_ACP_TRACE";
export const MOCK_ACP_LIST_SEPARATOR = ",";
export const MOCK_ACP_BINARY_RELATIVE =
  "../../../tests/fixtures/mock-acp/bin/acp-agent.mjs";
