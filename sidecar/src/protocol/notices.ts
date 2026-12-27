import { z } from "zod";
import { ToolItemSchema } from "./tool-items.js";

const AutoFixNoticeSchema = z.object({
  kind: z.literal("autofix"),
  attempt: z.number(),
  maxAttempts: z.number(),
  errors: z.array(z.string()),
  timestampMs: z.number(),
});

const PermissionExpiredNoticeSchema = z.object({
  kind: z.literal("permission_expired"),
  toolName: z.string(),
  item: ToolItemSchema,
  summary: z.string(),
  timestampMs: z.number(),
});

const QuestionSkippedNoticeSchema = z.object({
  kind: z.literal("question_skipped"),
  header: z.string(),
  timestampMs: z.number(),
});

const ModelFallbackNoticeSchema = z.object({
  kind: z.literal("model_fallback"),
  requestedModel: z.string(),
  usedModel: z.string(),
  timestampMs: z.number(),
});

const AutoUnavailableNoticeSchema = z.object({
  kind: z.literal("auto_unavailable"),
  model: z.string(),
  timestampMs: z.number(),
});

/** Shown live only, never stored: a queued message the server did not take, or an edit of one. */
const QueueFullNoticeSchema = z.object({
  kind: z.literal("queue_full"),
  summary: z.string(),
  timestampMs: z.number(),
});

export const NoticeSchema = z.discriminatedUnion("kind", [
  AutoFixNoticeSchema,
  PermissionExpiredNoticeSchema,
  QuestionSkippedNoticeSchema,
  ModelFallbackNoticeSchema,
  AutoUnavailableNoticeSchema,
  QueueFullNoticeSchema,
]);

export type NoticeType = z.infer<typeof NoticeSchema>;
