import { z } from "zod";
import { type ItemArgs, itemArgs, textArg } from "../../agent/tool-items.js";
import type { JsonValue } from "../../protocol/json.js";
import {
  type FileChange,
  PATCH_KINDS,
  type TodoStep,
  type ToolItem,
} from "../../protocol/tool-items.js";

/**
 * The names the Codex adapter gives the calls it reports: Codex's own item
 * types, the plan it updates during a turn and the one it proposes in Plan
 * only. MCP calls keep the `mcp__<server>__<tool>` name every provider gives
 * them.
 */
export const CODEX_TOOL_NAMES = {
  COMMAND: "commandExecution",
  FILE_CHANGE: "fileChange",
  PLAN: "turnPlan",
  PROPOSED_PLAN: "proposedPlan",
} as const;

const TODO_STATUS_BY_PLAN_STATUS = new Map<string, string>([
  ["pending", "pending"],
  ["inProgress", "in_progress"],
  ["completed", "completed"],
]);

const ChangeSchema = z.object({
  path: z.string().catch(""),
  kind: z.enum(PATCH_KINDS).catch("update"),
  diff: z.string().catch(""),
  move_path: z.string().optional().catch(undefined),
});

/**
 * A call's changes: the `changes` of a whole patch, as its approval carries
 * them, or the one change a tool row reports.
 */
const ChangesSchema = z.union([
  z.object({ changes: z.array(ChangeSchema) }).transform((v) => v.changes),
  ChangeSchema.transform((change) => [change]),
]);

function fileChanges(args: ItemArgs): FileChange[] {
  return ChangesSchema.parse(args).map((change) => {
    const fileChange: FileChange = {
      path: change.path,
      edit: { type: "patch", kind: change.kind, diff: change.diff },
    };
    if (change.move_path !== undefined) fileChange.movePath = change.move_path;
    return fileChange;
  });
}

const PlanSchema = z
  .object({
    plan: z.array(
      z.object({ step: z.string().catch(""), status: z.string().catch("") }),
    ),
  })
  .catch({ plan: [] });

function planTodos(args: ItemArgs): TodoStep[] {
  return PlanSchema.parse(args).plan.map((entry) => ({
    content: entry.step,
    activeForm: entry.step,
    status: TODO_STATUS_BY_PLAN_STATUS.get(entry.status) ?? entry.status,
  }));
}

/** A call the Codex adapter reported, as the item it is; undefined for any other name. */
export function codexToolItem(
  name: string,
  args: JsonValue,
): ToolItem | undefined {
  const parsed = itemArgs(args);
  switch (name) {
    case CODEX_TOOL_NAMES.COMMAND:
      return { type: "command", command: textArg(parsed, "command") };
    case CODEX_TOOL_NAMES.FILE_CHANGE:
      return { type: "file_change", changes: fileChanges(parsed) };
    case CODEX_TOOL_NAMES.PLAN:
      return { type: "todo", todos: planTodos(parsed) };
    case CODEX_TOOL_NAMES.PROPOSED_PLAN:
      return { type: "plan", plan: textArg(parsed, "plan") };
    default:
      return undefined;
  }
}
