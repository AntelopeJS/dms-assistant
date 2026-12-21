/** How a saved prompt came to start a conversation: run by its member, or by its schedule. */
export const PROMPT_ORIGIN_KINDS = ["saved", "scheduled"] as const;
export type PromptOriginKind = (typeof PROMPT_ORIGIN_KINDS)[number];

export const MAX_PROMPT_ID_CHARS = 64;
export const MAX_PROMPT_NAME_CHARS = 80;
