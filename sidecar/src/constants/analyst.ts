export const ANALYST_LIST_PAGES_TOOL_NAME = "data_list_pages";
export const ANALYST_DESCRIBE_PAGE_TOOL_NAME = "data_describe_page";
export const ANALYST_READ_ROWS_TOOL_NAME = "data_read_rows";
export const ANALYST_LOAD_TOOL_NAME = "data_load";
export const ANALYST_COMPUTE_TOOL_NAME = "data_compute";
export const ANALYST_LIST_ACTIONS_TOOL_NAME = "list_actions";
export const ANALYST_PROPOSE_ACTION_TOOL_NAME = "propose_action";
export const ANALYST_EXECUTE_ACTION_TOOL_NAME = "execute_action";

export const BUILDER_REFUSED_MESSAGE =
  "Builder is not available here: this conversation can only run in Analyst mode.";

/**
 * The codes a refusal carries on its `run_error`, so the chat acts on it:
 * `member_credential_missing` is worded in the user's language, and
 * `conversation_refused` makes it leave a conversation the user may not use.
 */
export const TURN_ERROR_CODES = [
  "member_credential_missing",
  "conversation_refused",
] as const;
export type TurnErrorCode = (typeof TURN_ERROR_CODES)[number];

/**
 * Why a member-subscription turn did not start: the member linked no Claude or
 * Codex subscription, and the assistant never runs on the server's instead.
 */
export const MEMBER_CREDENTIAL_MISSING_MESSAGE =
  "Link your subscription to use the assistant: add your Claude or ChatGPT subscription in My AI agents.";

/** Where the DMS serves its MCP tools, under the backend's origin. */
export const DMS_MCP_ROUTE_PATH = "/dms/mcp";
/** The header naming the MCP session a call belongs to: the conversation. */
export const MCP_SESSION_HEADER = "mcp-session-id";
/** The header the sidecar declares its MCP client capabilities on with every call, so any DMS instance knows it answers elicitations and keeps user-addressed blocks from the model. */
export const MCP_CLIENT_CAPABILITIES_HEADER = "mcp-client-capabilities";
/**
 * What the sidecar declares in {@link MCP_CLIENT_CAPABILITIES_HEADER}:
 * `elicitation` (it asks the user what the DMS asks) and `user-content` (it
 * shows a block annotated `audience: ["user"]` in the chat and never sends it
 * to the model).
 */
export const DECLARED_CLIENT_CAPABILITIES = "elicitation, user-content";
/** How long a call to `/dms/mcp` may go without an answer before it is abandoned, a question to the user aside. */
export const DATA_RELAY_TIMEOUT_MS = 60_000;
/** The MCP revision the sidecar speaks to `/dms/mcp`: the first with elicitation. */
export const DMS_MCP_PROTOCOL_VERSION = "2025-06-18";
/** The `_meta` key of a `/dms/mcp` elicitation that carries an action's preview. */
export const DMS_ACTION_PREVIEW_META_KEY = "antelopejs.dms/actionPreview";
/** The frame the sidecar asks the backend with for member tokens of another scope. */
export const MEMBER_TOKEN_REQUEST_TYPE = "member_token_request";
/** How long a turn waits for the token it asked the backend for before it runs with the one it has. */
export const MEMBER_TOKEN_WAIT_MS = 10_000;
export const DATA_RELAY_LOG_PREFIX = "[dms-assistant analyst]";

/** The most rows one data_read_rows call returns, as `/dms/mcp` caps it. */
export const DATA_ROW_CAP = 20;

/**
 * Why an ACP agent cannot run Analyst: only Claude Code and Codex start with
 * no built-in tool, and an ACP agent's own tools read the project's files.
 */
export const ANALYST_NATIVE_ONLY_REASON =
  "Analyst runs on Claude Code or Codex only. Pick one of them in the assistant's settings.";
