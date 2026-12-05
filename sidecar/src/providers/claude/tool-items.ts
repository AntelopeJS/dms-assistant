import { z } from "zod";
import {
  firstTextArg,
  type ItemArgs,
  itemArgs,
  textArg,
} from "../../agent/tool-items.js";
import type { JsonValue } from "../../protocol/json.js";
import type {
  FileEdit,
  ReplaceStep,
  TodoStep,
  ToolItem,
} from "../../protocol/tool-items.js";

type ItemMapper = (args: ItemArgs) => ToolItem;

const ReplaceStepSchema = z
  .object({
    old_string: z.string().catch(""),
    new_string: z.string().catch(""),
    replace_all: z.boolean().catch(false),
  })
  .catch({ old_string: "", new_string: "", replace_all: false });

const ReplaceStepListSchema = z.array(ReplaceStepSchema).catch([]);

function replaceStep(value: JsonValue | undefined): ReplaceStep {
  const step = ReplaceStepSchema.parse(value);
  return {
    oldText: step.old_string,
    newText: step.new_string,
    replaceAll: step.replace_all,
  };
}

function fileChange(pathKey: string, edit: (args: ItemArgs) => FileEdit) {
  return (args: ItemArgs): ToolItem => ({
    type: "file_change",
    changes: [{ path: textArg(args, pathKey), edit: edit(args) }],
  });
}

const TodoSchema = z
  .object({
    content: z.string().catch(""),
    activeForm: z.string().min(1).optional().catch(undefined),
    status: z.string().catch("pending"),
  })
  .catch({ content: "", status: "pending" });

/** Every todo the call sent, unreadable ones kept empty so the count holds. */
function todos(args: ItemArgs): TodoStep[] {
  const listed = Object.hasOwn(args, "todos") ? args.todos : undefined;
  if (!Array.isArray(listed)) return [];
  return listed.map((todo) => TodoSchema.parse(todo));
}

const subagent: ItemMapper = (args) => ({
  type: "subagent",
  description: textArg(args, "description"),
});

/**
 * Claude Code's built-in tools that an item type describes, by the name the
 * SDK gives them. The ones it no longer ships (`Task`, `MultiEdit`, `LS`,
 * `NotebookRead`) stay for the transcripts that hold them.
 */
const CLAUDE_TOOL_ITEMS: ReadonlyMap<string, ItemMapper> = new Map([
  ["Bash", (args) => ({ type: "command", command: textArg(args, "command") })],
  [
    "Write",
    fileChange("file_path", (args) => ({
      type: "write",
      content: textArg(args, "content"),
    })),
  ],
  [
    "Edit",
    fileChange("file_path", (args) => ({
      type: "replace",
      steps: [replaceStep(args)],
    })),
  ],
  [
    "MultiEdit",
    fileChange("file_path", (args) => ({
      type: "replace",
      steps: ReplaceStepListSchema.parse(args.edits).map(replaceStep),
    })),
  ],
  ["NotebookEdit", fileChange("notebook_path", () => ({ type: "notebook" }))],
  ["Read", (args) => ({ type: "file_read", path: textArg(args, "file_path") })],
  [
    "NotebookRead",
    (args) => ({ type: "file_read", path: textArg(args, "notebook_path") }),
  ],
  [
    "Glob",
    (args) => ({
      type: "file_search",
      scope: "names",
      pattern: textArg(args, "pattern"),
      path: textArg(args, "path"),
    }),
  ],
  [
    "Grep",
    (args) => ({
      type: "file_search",
      scope: "contents",
      pattern: textArg(args, "pattern"),
      path: textArg(args, "path"),
    }),
  ],
  [
    "LS",
    (args) => ({
      type: "file_search",
      scope: "folder",
      pattern: "",
      path: textArg(args, "path"),
    }),
  ],
  ["WebFetch", (args) => ({ type: "web_fetch", url: textArg(args, "url") })],
  [
    "WebSearch",
    (args) => ({ type: "web_search", query: textArg(args, "query") }),
  ],
  ["TodoWrite", (args) => ({ type: "todo", todos: todos(args) })],
  ["Task", subagent],
  ["Agent", subagent],
  ["ExitPlanMode", (args) => ({ type: "plan", plan: textArg(args, "plan") })],
  [
    "Skill",
    (args) => ({
      type: "skill",
      name: firstTextArg(args, ["skill", "command"]),
    }),
  ],
  [
    "ToolSearch",
    (args) => ({ type: "tool_search", query: textArg(args, "query") }),
  ],
]);

/**
 * A Claude Code built-in call as the item it is; undefined for a tool no item
 * type describes, which stays a generic tool, and for MCP tools.
 */
export function claudeToolItem(
  name: string,
  args: JsonValue,
): ToolItem | undefined {
  return CLAUDE_TOOL_ITEMS.get(name)?.(itemArgs(args));
}
