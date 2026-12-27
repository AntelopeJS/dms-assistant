import { z } from "zod";
import { type ItemArgs, itemArgs, textArg } from "../../agent/tool-items.js";
import type { JsonValue } from "../../protocol/json.js";
import {
  FILE_SEARCH_SCOPES,
  type FileChange,
  type ToolItem,
} from "../../protocol/tool-items.js";

/**
 * The names the ACP adapter gives the calls it reports, one per kind of call
 * an item type describes. A call no item type describes keeps the name its
 * agent gave it, and MCP calls the `mcp__<server>__<tool>` every provider
 * gives them.
 */
export const ACP_TOOL_NAMES = {
  COMMAND: "acp_command",
  FILE_CHANGE: "acp_file_change",
  FILE_READ: "acp_file_read",
  FILE_SEARCH: "acp_file_search",
  WEB_FETCH: "acp_web_fetch",
} as const;

/** What an ACP call that changes files does to one of them. */
const ACP_CHANGE_KINDS = ["edit", "delete", "move"] as const;
export type AcpChangeKind = (typeof ACP_CHANGE_KINDS)[number];

/**
 * One file change as the arguments of an ACP call keep it, a type alias so it
 * serialises as JSON. The description of a call writes it, and the item of a
 * stored call reads it back.
 */
export type ChangeArgs = {
  path: string;
  kind: AcpChangeKind;
  oldText?: string;
  newText?: string;
  replaceAll?: boolean;
  /** The change as a unified diff, when the agent gives no texts. */
  diff?: string;
  move_path?: string;
};

const ChangeSchema = z.object({
  path: z.string().catch(""),
  kind: z.enum(ACP_CHANGE_KINDS).catch("edit"),
  oldText: z.string().optional().catch(undefined),
  newText: z.string().optional().catch(undefined),
  replaceAll: z.boolean().optional().catch(undefined),
  diff: z.string().optional().catch(undefined),
  move_path: z.string().optional().catch(undefined),
}) satisfies z.ZodType<ChangeArgs, unknown>;

const ChangesSchema = z
  .object({ changes: z.array(ChangeSchema) })
  .catch({ changes: [] });

/** What the agent says one change does, as the item that describes the edit. */
function editOf(change: ChangeArgs): FileChange["edit"] {
  if (change.kind === "delete") {
    return { type: "patch", kind: "delete", diff: "" };
  }
  if (change.newText === undefined) {
    return { type: "patch", kind: "update", diff: change.diff ?? "" };
  }
  if (change.oldText === undefined) {
    return { type: "write", content: change.newText };
  }
  return {
    type: "replace",
    steps: [
      {
        oldText: change.oldText,
        newText: change.newText,
        replaceAll: change.replaceAll === true,
      },
    ],
  };
}

function fileChanges(args: ItemArgs): FileChange[] {
  return ChangesSchema.parse(args).changes.map((change) => {
    const fileChange: FileChange = {
      path: change.path,
      edit: editOf(change),
    };
    if (change.move_path !== undefined) fileChange.movePath = change.move_path;
    return fileChange;
  });
}

const ScopeSchema = z.enum(FILE_SEARCH_SCOPES).catch("contents");

/** A call the ACP adapter reported, as the item it is; undefined for any other name. */
export function acpToolItem(
  name: string,
  args: JsonValue,
): ToolItem | undefined {
  const parsed = itemArgs(args);
  switch (name) {
    case ACP_TOOL_NAMES.COMMAND:
      return { type: "command", command: textArg(parsed, "command") };
    case ACP_TOOL_NAMES.FILE_CHANGE:
      return { type: "file_change", changes: fileChanges(parsed) };
    case ACP_TOOL_NAMES.FILE_READ:
      return { type: "file_read", path: textArg(parsed, "path") };
    case ACP_TOOL_NAMES.FILE_SEARCH:
      return {
        type: "file_search",
        scope: ScopeSchema.parse(parsed.scope),
        pattern: textArg(parsed, "pattern"),
        path: textArg(parsed, "path"),
      };
    case ACP_TOOL_NAMES.WEB_FETCH:
      return { type: "web_fetch", url: textArg(parsed, "url") };
    default:
      return undefined;
  }
}
