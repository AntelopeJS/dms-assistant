import { z } from "zod";
import { PROMPT_ORIGIN_KINDS } from "../constants/saved-prompts.js";
import { GENERATION_MODES } from "../state/settings-types.js";
import { ASSISTANT_MODES } from "../state/assistant-mode.js";
import { PROVIDER_NAMES } from "../state/types.js";

/** The saved prompt a conversation was started to run. */
export const ConversationOriginSchema = z.object({
  kind: z.enum(PROMPT_ORIGIN_KINDS),
  promptId: z.string(),
  promptName: z.string(),
});

export const ConversationSummarySchema = z.object({
  id: z.string(),
  title: z.string(),
  createdAtMs: z.number(),
  updatedAtMs: z.number(),
  messageCount: z.number(),
  provider: z.enum(PROVIDER_NAMES).optional(),
  totalTokens: z.number(),
  cacheReadTokens: z.number(),
  filesChanged: z.number(),
  filesUndone: z.number(),
  isRunning: z.boolean(),
  pendingApprovals: z.number(),
  pendingQuestions: z.number(),
  generationMode: z.enum(GENERATION_MODES),
  assistant: z.enum(ASSISTANT_MODES),
  origin: ConversationOriginSchema.optional(),
});
