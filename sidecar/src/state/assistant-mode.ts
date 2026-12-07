/**
 * Builder edits the project and reads the database catalog; Analyst answers
 * questions about the data the user who asks may see.
 */
export const ASSISTANT_MODES = ["builder", "analyst"] as const;
export type AssistantMode = (typeof ASSISTANT_MODES)[number];
