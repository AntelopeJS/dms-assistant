import { z } from "zod";
import { JsonValueSchema } from "./json.js";

const ActionChangeSchema = z.object({
  field: z.string(),
  label: z.string().optional(),
  language: z.string().optional(),
  before: JsonValueSchema,
  after: JsonValueSchema,
});

const ActionFieldSchema = z.object({
  id: z.string(),
  label: z.string().optional(),
  value: JsonValueSchema,
});

/**
 * A dashboard action the DMS asks the user to confirm before it runs it, as
 * the DMS previewed it: what it does, on which page, table and rows, the
 * changes of an edit, one per language for a translated field, or the values
 * of an add, each value of the action's dialog with its label, and what the
 * action's own dialog says. The user's answer goes back to the DMS, which runs
 * it only on a confirmation.
 */
export const ActionPreviewSchema = z.object({
  type: z.literal("action"),
  proposalId: z.string(),
  expiresAt: z.string(),
  action: z.object({
    id: z.string(),
    label: z.string(),
    kind: z.string(),
    destructive: z.boolean(),
  }),
  page: z.object({ path: z.string(), title: z.string().optional() }),
  table: z.object({ title: z.string(), location: z.string() }),
  rows: z.object({
    count: z.number(),
    named: z.array(z.object({ id: z.string(), label: z.string() })),
  }),
  diff: z
    .array(
      z.object({
        rowId: z.string(),
        label: z.string(),
        changes: z.array(ActionChangeSchema),
      }),
    )
    .optional(),
  values: z.record(z.string(), JsonValueSchema).optional(),
  fields: z.array(ActionFieldSchema).optional(),
  dialog: z
    .object({
      title: z.string().optional(),
      description: z.string().optional(),
      impact: z
        .array(z.object({ label: z.string(), count: z.number().optional() }))
        .optional(),
      confirmText: z.string().optional(),
      confirmTextCaseInsensitive: z.boolean().optional(),
      tone: z.string().optional(),
    })
    .optional(),
  undoOf: z.string().optional(),
});

export type ActionPreviewType = z.infer<typeof ActionPreviewSchema>;
