import { z } from "zod";
import { JsonValueSchema } from "./json.js";

const ArgsSchema = z.record(z.string(), JsonValueSchema);

/** One `old → new` replacement of an edit. */
export const ReplaceStepSchema = z.object({
  oldText: z.string(),
  newText: z.string(),
  replaceAll: z.boolean(),
});

export const PATCH_KINDS = ["add", "delete", "update"] as const;

/**
 * What a change does to its file: writes it whole, replaces text in it,
 * applies a unified diff to it, or edits a notebook cell.
 */
export const FileEditSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("write"), content: z.string() }),
  z.object({ type: z.literal("replace"), steps: z.array(ReplaceStepSchema) }),
  z.object({
    type: z.literal("patch"),
    kind: z.enum(PATCH_KINDS),
    diff: z.string(),
  }),
  z.object({ type: z.literal("notebook") }),
]);

/** One file a change writes, and where it moves the file to when it does. */
export const FileChangeSchema = z.object({
  path: z.string(),
  movePath: z.string().optional(),
  edit: FileEditSchema,
});

/** A step of the agent's todo list, in Claude Code's three statuses or another a provider reported. */
export const TodoStepSchema = z.object({
  content: z.string(),
  activeForm: z.string().optional(),
  status: z.string(),
});

export const FILE_SEARCH_SCOPES = ["names", "contents", "folder"] as const;

/**
 * A tool call as every part of the sidecar and the chat reads it, whatever
 * provider made it. Each provider adapter maps its own calls to one of these;
 * a call no other type describes is a `tool`, named as the provider named it.
 */
export const ToolItemSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("command"), command: z.string() }),
  z.object({
    type: z.literal("file_change"),
    changes: z.array(FileChangeSchema),
  }),
  z.object({ type: z.literal("file_read"), path: z.string() }),
  z.object({
    type: z.literal("file_search"),
    scope: z.enum(FILE_SEARCH_SCOPES),
    pattern: z.string(),
    path: z.string(),
  }),
  z.object({ type: z.literal("web_search"), query: z.string() }),
  z.object({ type: z.literal("web_fetch"), url: z.string() }),
  z.object({ type: z.literal("todo"), todos: z.array(TodoStepSchema) }),
  z.object({ type: z.literal("plan"), plan: z.string() }),
  z.object({ type: z.literal("subagent"), description: z.string() }),
  z.object({ type: z.literal("skill"), name: z.string() }),
  z.object({ type: z.literal("tool_search"), query: z.string() }),
  z.object({
    type: z.literal("mcp_tool"),
    server: z.string(),
    tool: z.string(),
    args: ArgsSchema,
  }),
  z.object({ type: z.literal("tool"), name: z.string(), args: ArgsSchema }),
]);

export type ReplaceStep = z.infer<typeof ReplaceStepSchema>;
export type PatchKind = (typeof PATCH_KINDS)[number];
export type FileEdit = z.infer<typeof FileEditSchema>;
export type FileChange = z.infer<typeof FileChangeSchema>;
export type TodoStep = z.infer<typeof TodoStepSchema>;
export type FileSearchScope = (typeof FILE_SEARCH_SCOPES)[number];
export type ToolItem = z.infer<typeof ToolItemSchema>;
export type ToolItemType = ToolItem["type"];
export type ToolItemOf<T extends ToolItemType> = Extract<ToolItem, { type: T }>;
