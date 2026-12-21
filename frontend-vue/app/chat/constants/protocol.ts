export const CLIENT_MESSAGE_TYPES = {
	HELLO: "hello",
	USER_MESSAGE: "user_message",
	PERMISSION_RESPONSE: "permission_response",
	QUESTION_RESPONSE: "question_response",
	LIST_CONVERSATIONS: "list_conversations",
	DELETE_CONVERSATION: "delete_conversation",
	SET_SETTINGS: "set_settings",
	INTERRUPT_TURN: "interrupt_turn",
	QUEUE_ENQUEUE: "queue_enqueue",
	QUEUE_CANCEL: "queue_cancel",
	QUEUE_UPDATE: "queue_update",
	QUEUE_MOVE: "queue_move",
	QUEUE_CLEAR: "queue_clear",
	REVOKE_RULE: "revoke_rule",
	SET_CONVERSATION_MODE: "set_conversation_mode",
	STOP_AUTOFIX: "stop_autofix",
	RETRY_TURN: "retry_turn",
	CHANGE_SET_ACTION: "change_set_action",
} as const;

/**
 * Pages of the dms-assistant module the chat links to. Module pages live under
 * `/modules/<moduleId>/<slug>`.
 */
export const SETTINGS_PAGE_PATH = "/modules/ai/settings";
export const CHANGES_PAGE_PATH = "/modules/ai/changes";
export const ACTIVITY_PAGE_PATH = "/modules/ai/activity";
/** The Prompts page, outside the module: every member who chats opens it. */
export const PROMPTS_PAGE_PATH = "/assistant/prompts";
export const CHANGE_SET_QUERY_KEY = "set";

/** The member's saved prompts: listed with `GET`, one saved with `POST`. */
export const SAVED_PROMPTS_PATH = "/ai/prompts";
/** How many saved prompts the empty chat offers. */
export const EMPTY_CHAT_PROMPTS = 5;

export const SERVER_EVENT_TYPES = {
	ASSISTANT_MESSAGE_CHUNK: "assistant_message_chunk",
	TOOL_CALL_START: "tool_call_start",
	TOOL_CALL_END: "tool_call_end",
	RUN_DONE: "run_done",
	RUN_ERROR: "run_error",
	RUN_RESUMED: "run_resumed",
	CONVERSATION_CLOSED: "conversation_closed",
	CONVERSATION_SNAPSHOT: "conversation_snapshot",
	CONVERSATION_LIST: "conversation_list",
	SETTINGS_UPDATE: "settings_update",
	PERMISSION_REQUEST: "permission_request",
	PERMISSION_EXPIRED: "permission_expired",
	PERMISSION_RESOLVED: "permission_resolved",
	RULES_STATE: "rules_state",
	ASK_QUESTION: "ask_question",
	QUESTION_EXPIRED: "question_expired",
	QUEUE_STATE: "queue_state",
	USER_MESSAGE_ECHO: "user_message_echo",
	RUN_PROGRESS: "run_progress",
	CONVERSATION_MODE: "conversation_mode",
	NOTICE: "notice",
	CHANGE_SET: "change_set",
	USAGE: "usage",
	ANALYST_ACTIONS: "analyst_actions",
	DASHBOARD_DATA_CHANGED: "dashboard_data_changed",
	DATA_RESULT: "data_result",
} as const;

/** The code a `run_error` carries when the backend refuses a turn for a reason the chat words itself. */
export const RUN_ERROR_CODES = {
	SUBSCRIPTION_NOT_LINKED: "member_credential_missing",
} as const;

/** The chat's own wording of each coded turn error. */
export const RUN_ERROR_KEYS: ReadonlyMap<string, string> = new Map([
	[
		RUN_ERROR_CODES.SUBSCRIPTION_NOT_LINKED,
		"dms_assistant.panel.errors.subscription_not_linked",
	],
]);

/** The role the chat says hello with. */
export const CHAT_ROLE = "chat";

export const CONNECTION_STATUSES = {
	CONNECTING: "connecting",
	CONNECTED: "connected",
	DISCONNECTED: "disconnected",
	RECONNECTING: "reconnecting",
} as const;

export type ConnectionStatus =
	(typeof CONNECTION_STATUSES)[keyof typeof CONNECTION_STATUSES];

/** The wire's most a "Suggest a change" text may carry. */
export const FEEDBACK_MAX_CHARS = 2000;
