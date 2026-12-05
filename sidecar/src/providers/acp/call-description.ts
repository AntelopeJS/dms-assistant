import { z } from "zod";
import {
  type ItemArgs,
  itemArgs,
  mcpToolName,
  textArg,
} from "../../agent/tool-items.js";
import { DMS_MCP_SERVER_KEY, MCP_SERVER_KEY } from "../../constants/mcp.js";
import type { JsonValue } from "../../protocol/json.js";
import {
  type ToolCallFields,
  type ToolCallKind,
  type ToolCallStatus,
  type ToolContent,
  toolContentOf,
  TOOL_CALL_KINDS,
  TOOL_CALL_STATUSES,
} from "./schemas.js";
import { ACP_TOOL_NAMES } from "./tool-items.js";

/** What the agent has said of one tool call so far, its updates folded in. */
export interface CallRecord {
  id: string;
  title: string;
  kind: ToolCallKind;
  status: ToolCallStatus;
  content: ToolContent[];
  locations: string[];
  rawInput: JsonValue | undefined;
  rawOutput: JsonValue | undefined;
}

/** A call as the sidecar names it: the provider's own name and arguments, which a transcript keeps. */
export interface DescribedCall {
  toolName: string;
  args: JsonValue;
}

function kindOf(kind: string | null | undefined): ToolCallKind | undefined {
  return TOOL_CALL_KINDS.find((candidate) => candidate === kind);
}

function statusOf(
  status: string | null | undefined,
): ToolCallStatus | undefined {
  return TOOL_CALL_STATUSES.find((candidate) => candidate === status);
}

/** A call the agent has just announced: what the first frame says, `pending` unless it says otherwise. */
export function openCall(fields: ToolCallFields): CallRecord {
  return mergeCall(
    {
      id: fields.toolCallId,
      title: "",
      kind: "other",
      status: "pending",
      content: [],
      locations: [],
      rawInput: undefined,
      rawOutput: undefined,
    },
    fields,
  );
}

/**
 * The call with an update folded in. A field an update leaves out, or sends as
 * null, keeps what the call had; a list it sends replaces the old one.
 */
export function mergeCall(
  call: CallRecord,
  update: ToolCallFields,
): CallRecord {
  return {
    id: call.id,
    title: update.title ?? call.title,
    kind: kindOf(update.kind) ?? call.kind,
    status: statusOf(update.status) ?? call.status,
    content:
      update.content === undefined || update.content === null
        ? call.content
        : toolContentOf(update.content),
    locations:
      update.locations?.map((location) => location.path) ?? call.locations,
    rawInput: update.rawInput ?? call.rawInput,
    rawOutput: update.rawOutput ?? call.rawOutput,
  };
}

/** What an MCP tool's own name is made of: nothing a shell or a path could carry. */
const PLAIN_TOOL_NAME = /^[A-Za-z0-9_-]+$/;

/**
 * The server and tool of a call to one of the chat's own MCP servers, read
 * from the title an agent gives it. The agent recorded in the transcripts
 * names an MCP call `<server>_<tool>`, as `dms_echo_note`; `mcp_<server>_<tool>`
 * is the qualified form other agents may use. What follows the server's name
 * is read as a tool only when it is a plain tool name: any other title is an
 * agent's free text, which a command or a path may start with.
 */
export function firstPartyMcpCall(
  title: string,
): { server: string; tool: string } | undefined {
  for (const server of [MCP_SERVER_KEY, DMS_MCP_SERVER_KEY]) {
    for (const prefix of [`${server}_`, `mcp_${server}_`]) {
      if (!title.startsWith(prefix)) continue;
      const tool = title.slice(prefix.length);
      if (PLAIN_TOOL_NAME.test(tool)) return { server, tool };
    }
  }
  return undefined;
}

const COMMAND_KEYS = ["command", "cmd"] as const;

const CommandSchema = z.union([
  z.string(),
  z.array(z.string()).transform((parts) => parts.join(" ")),
]);

function commandOf(call: CallRecord, input: ItemArgs): string {
  for (const key of COMMAND_KEYS) {
    const parsed = CommandSchema.safeParse(input[key]);
    if (parsed.success && parsed.data !== "") return parsed.data;
  }
  return call.title;
}

function commandArgs(call: CallRecord, input: ItemArgs): JsonValue {
  const command = commandOf(call, input);
  const cwd = textArg(input, "cwd");
  return cwd === "" ? { command } : { command, cwd };
}

const PATH_KEYS = ["filePath", "file_path", "path", "file"] as const;
const OLD_TEXT_KEYS = [
  "oldString",
  "old_string",
  "oldText",
  "old_text",
] as const;
const NEW_TEXT_KEYS = [
  "newString",
  "new_string",
  "newText",
  "new_text",
  "content",
  "text",
] as const;
const MOVE_TARGET_KEYS = ["destination", "newPath", "new_path", "to"] as const;

const TextSchema = z.string();

/** The first of `keys` the call sent as a string, an empty one included: writing nothing is not writing unknown content. */
function firstText(
  input: ItemArgs,
  keys: readonly string[],
): string | undefined {
  for (const key of keys) {
    const parsed = TextSchema.safeParse(input[key]);
    if (parsed.success) return parsed.data;
  }
  return undefined;
}

/** One file change as the arguments of a call keep it, a type alias so it serialises as JSON. */
type ChangeArgs = {
  path: string;
  kind: ToolCallKind;
  oldText?: string;
  newText?: string;
  replaceAll?: boolean;
  move_path?: string;
};

function diffChanges(call: CallRecord): ChangeArgs[] {
  return call.content.flatMap((item): ChangeArgs[] => {
    if (item.type !== "diff") return [];
    const change: ChangeArgs = {
      path: item.path,
      kind: "edit",
      newText: item.newText,
    };
    if (item.oldText !== undefined && item.oldText !== null) {
      change.oldText = item.oldText;
    }
    return [change];
  });
}

function inputChange(call: CallRecord, input: ItemArgs): ChangeArgs[] {
  const path = firstText(input, PATH_KEYS) ?? call.locations[0];
  if (path === undefined) return [];
  const change: ChangeArgs = { path, kind: call.kind };
  const oldText = firstText(input, OLD_TEXT_KEYS);
  const newText = firstText(input, NEW_TEXT_KEYS);
  if (oldText !== undefined) change.oldText = oldText;
  if (newText !== undefined) change.newText = newText;
  if (input.replaceAll === true || input.replace_all === true) {
    change.replaceAll = true;
  }
  const moved = firstText(input, MOVE_TARGET_KEYS);
  if (moved !== undefined) change.move_path = moved;
  return [change];
}

function locationChanges(call: CallRecord): ChangeArgs[] {
  return call.locations.map((path) => ({ path, kind: call.kind }));
}

/**
 * The files a call changes, from the most exact account the agent gave: the
 * diffs it reported, else its own arguments, else the places it said it works
 * in. A call that names no file yields no change.
 */
function changesOf(call: CallRecord, input: ItemArgs): ChangeArgs[] {
  const diffs = diffChanges(call);
  if (diffs.length > 0) return diffs;
  const fromInput = inputChange(call, input);
  return fromInput.length > 0 ? fromInput : locationChanges(call);
}

function readPath(call: CallRecord, input: ItemArgs): string {
  return firstText(input, PATH_KEYS) ?? call.locations[0] ?? "";
}

const FOLDER_LISTING_TITLE = /\b(ls|list|tree)\b/i;
const NAME_SEARCH_TITLE = /\b(glob|find|file)\b/i;

function searchArgs(call: CallRecord, input: ItemArgs): JsonValue {
  const isFolder = FOLDER_LISTING_TITLE.test(call.title);
  const scope = isFolder
    ? "folder"
    : NAME_SEARCH_TITLE.test(call.title)
      ? "names"
      : "contents";
  return {
    scope,
    pattern: textArg(input, "pattern") || textArg(input, "query"),
    path: firstText(input, PATH_KEYS) ?? call.locations[0] ?? "",
  };
}

function genericName(call: CallRecord): string {
  if (call.title !== "") return call.title;
  return call.kind;
}

/**
 * The name and arguments a call is reported under. The kind the agent gave
 * decides, and a kind no item type describes keeps the agent's own title. A
 * call the agent files under no kind, or under `other`, whose title names a
 * tool of one of the chat's own MCP servers is an MCP call: a call of any
 * other kind is what that kind says, whatever its title starts with.
 */
export function describeCall(call: CallRecord): DescribedCall {
  const input = itemArgs(call.rawInput ?? {});
  const mcp = call.kind === "other" ? firstPartyMcpCall(call.title) : undefined;
  if (mcp !== undefined) {
    return { toolName: mcpToolName(mcp.server, mcp.tool), args: input };
  }
  switch (call.kind) {
    case "execute":
      return {
        toolName: ACP_TOOL_NAMES.COMMAND,
        args: commandArgs(call, input),
      };
    case "edit":
    case "delete":
    case "move":
      return {
        toolName: ACP_TOOL_NAMES.FILE_CHANGE,
        args: { changes: changesOf(call, input) },
      };
    case "read":
      return {
        toolName: ACP_TOOL_NAMES.FILE_READ,
        args: { path: readPath(call, input) },
      };
    case "search":
      return {
        toolName: ACP_TOOL_NAMES.FILE_SEARCH,
        args: searchArgs(call, input),
      };
    case "fetch":
      return {
        toolName: ACP_TOOL_NAMES.WEB_FETCH,
        args: { url: textArg(input, "url") || call.title },
      };
    default:
      return { toolName: genericName(call), args: input };
  }
}

/** What a finished call returned: its text, else the raw output the agent sent. */
export function resultOf(call: CallRecord): JsonValue {
  const text = call.content.flatMap((item) =>
    item.type === "content" && item.content.text !== undefined
      ? [item.content.text]
      : [],
  );
  if (text.length > 0) return text.join("\n");
  return call.rawOutput ?? null;
}
