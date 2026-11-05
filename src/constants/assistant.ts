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
