/** The DMS permission a user needs to chat with the assistant. */
export const ASSISTANT_PERMISSION_ID = "ai.assistant";
export const ASSISTANT_PERMISSION_ICON = "i-ph-sparkle";

/**
 * Builder edits the project and reads the database catalog; Analyst answers
 * questions about the data the user who asks may see.
 */
export const ASSISTANT_MODES = ["builder", "analyst"] as const;
export type AssistantMode = (typeof ASSISTANT_MODES)[number];

export const HTTP_FORBIDDEN = 403;

const MS_PER_MINUTE = 60_000;

/**
 * What the tokens Analyst calls `/dms/mcp` with may do: read, and write. The
 * DMS decides per call what the member may do with it: it serves the action
 * tools only while the owner has turned agent actions on and the member holds
 * its act permission, and asks the member before each action runs.
 */
export const ANALYST_TOKEN_SCOPE = "read-write";
/** The client an Analyst member token is issued to, which the audit trail records for it. */
export const ANALYST_TOKEN_CLIENT = "dashboard-chat";
/** How long one Analyst member token lives. */
export const ANALYST_TOKEN_TTL_MS = 15 * MS_PER_MINUTE;
/** How long before a token expires the bridge sends the sidecar a fresh one. */
export const ANALYST_TOKEN_REFRESH_LEAD_MS = 5 * MS_PER_MINUTE;
