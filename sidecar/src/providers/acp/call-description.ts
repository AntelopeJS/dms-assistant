import { z } from "zod";
import { firstPartyTool, mayBeHeld } from "../../agent/item-kinds.js";
import {
  type ItemArgs,
  itemArgs,
  mcpToolName,
  textArg,
} from "../../agent/tool-items.js";
import { MCP_CALL_META_KEY } from "../../constants/acp-agents.js";
import {
  ASK_USER_ALIAS_TOOL_NAME,
  ASK_USER_TOOL_NAME,
  DMS_MCP_SERVER_KEY,
  MCP_SERVER_KEY,
} from "../../constants/mcp.js";
import type { JsonValue } from "../../protocol/json.js";
import {
  type ToolCallFields,
  type ToolCallKind,
  type ToolCallStatus,
  type ToolContent,
  toolContentOf,
} from "./schemas.js";
import {
  ACP_TOOL_NAMES,
  type AcpChangeKind,
  type ChangeArgs,
} from "./tool-items.js";

/** The server and tool of an MCP call. */
interface McpCall {
  server: string;
  tool: string;
}

/** What the agent has said of one tool call so far, its updates folded in. */
export interface CallRecord {
  id: string;
  title: string;
  /** Whether the agent's titles name an MCP call's server and tool. */
  hasToolNameInTitle: boolean;
  /** The MCP call the last update names in its `_meta`, `ask_user` under its own name. */
  namedMcpCall: McpCall | undefined;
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

/** A call the agent has just announced: what the first frame says, `pending` unless it says otherwise. */
export function openCall(
  fields: ToolCallFields,
  hasToolNameInTitle: boolean,
): CallRecord {
  return mergeCall(
    {
      id: fields.toolCallId,
      title: "",
      hasToolNameInTitle,
      namedMcpCall: undefined,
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

function isEmptyObject(value: JsonValue): boolean {
  return JSON.stringify(value) === "{}";
}

/** What the call works on: what the update says of it, unless it says nothing. */
function mergedInput(
  call: CallRecord,
  { rawInput }: ToolCallFields,
): JsonValue | undefined {
  if (rawInput === undefined || rawInput === null) return call.rawInput;
  return isEmptyObject(rawInput) ? (call.rawInput ?? rawInput) : rawInput;
}

function mcpCallNamedBy({ _meta }: ToolCallFields): McpCall | undefined {
  const mcp = _meta?.[MCP_CALL_META_KEY].mcp;
  if (mcp === undefined) return undefined;
  const isAliasedAskUser =
    mcp.server_name === MCP_SERVER_KEY &&
    mcp.tool_name === ASK_USER_ALIAS_TOOL_NAME;
  return {
    server: mcp.server_name,
    tool: isAliasedAskUser ? ASK_USER_TOOL_NAME : mcp.tool_name,
  };
}

/**
 * Whether the person is asked about the call in every mode: its `_meta` names
 * another server's tool, or one the DMS may hold, or nothing but a title that
 * may be anyone's says what it is. The agent that names its calls in `_meta`
 * sends no arguments and rewords the DMS's refusal, so the chat cannot tell
 * the repeat that confirms a held call from its first try.
 */
export function mustAskPerson({
  namedMcpCall,
  kind,
  hasToolNameInTitle,
}: CallRecord): boolean {
  if (namedMcpCall === undefined)
    return kind === "other" && !hasToolNameInTitle;
  const item = { type: "mcp_tool", ...namedMcpCall, args: {} } as const;
  return firstPartyTool(item) === undefined || mayBeHeld(item);
}

/**
 * The call with an update folded in. A field an update leaves out, or sends as
 * null, keeps what the call had; a list it sends replaces the old one. An agent
 * may ask for permission with no place and an empty input: the call keeps those
 * it was announced with.
 */
export function mergeCall(
  call: CallRecord,
  update: ToolCallFields,
): CallRecord {
  return {
    id: call.id,
    hasToolNameInTitle: call.hasToolNameInTitle,
    namedMcpCall: mcpCallNamedBy(update),
    title: update.title ?? call.title,
    kind: update.kind ?? call.kind,
    status: update.status ?? call.status,
    content:
      update.content === undefined || update.content === null
        ? call.content
        : toolContentOf(update.content),
    locations: update.locations?.length
      ? update.locations.map((location) => location.path)
      : call.locations,
    rawInput: mergedInput(call, update),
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
function firstPartyMcpCall({
  title,
  hasToolNameInTitle,
}: CallRecord): McpCall | undefined {
  if (!hasToolNameInTitle) return undefined;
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

const PATH_KEYS = [
  "filePath",
  "file_path",
  "path",
  "file",
  "fileName",
] as const;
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

function inputChange(
  call: CallRecord,
  input: ItemArgs,
  kind: AcpChangeKind,
): ChangeArgs[] {
  const path = firstText(input, PATH_KEYS) ?? call.locations[0];
  if (path === undefined) return [];
  const change: ChangeArgs = { path, kind };
  const oldText = firstText(input, OLD_TEXT_KEYS);
  const newText = firstText(input, NEW_TEXT_KEYS);
  if (oldText !== undefined) change.oldText = oldText;
  if (newText !== undefined) change.newText = newText;
  if (input.replaceAll === true || input.replace_all === true) {
    change.replaceAll = true;
  }
  const diff = firstText(input, ["diff"]);
  if (diff !== undefined) change.diff = diff;
  const moved = firstText(input, MOVE_TARGET_KEYS);
  if (moved !== undefined) change.move_path = moved;
  return [change];
}

const DIFF_HUNKS = /^@@/m;
const DIFF_SOURCE = /^--- (?:a(?=\/))?([^\t\n]+)/m;
const NO_FILE = "/dev/null";

/** The file a diff in the arguments starts from, which a patch that moves it names nowhere else. */
function diffSource(input: ItemArgs): string[] {
  const [header = ""] = textArg(input, "diff").split(DIFF_HUNKS);
  const source = DIFF_SOURCE.exec(header)?.[1];
  return source === undefined || source === NO_FILE ? [] : [source];
}

function isSamePath(a: string, b: string): boolean {
  return a === b || a.endsWith(`/${b}`) || b.endsWith(`/${a}`);
}

/**
 * The files a call changes, from the most exact account the agent gave: the
 * diffs it reported, else its own arguments. Every other place it said it works
 * in counts too, such as the file a patch moves. A call that names no file
 * yields no change.
 */
function changesOf(
  call: CallRecord,
  input: ItemArgs,
  kind: AcpChangeKind,
): ChangeArgs[] {
  const diffs = diffChanges(call);
  const told = diffs.length > 0 ? diffs : inputChange(call, input, kind);
  const named = told.flatMap(({ path, move_path }) => [
    path,
    move_path ?? path,
  ]);
  const others = [...call.locations, ...diffSource(input)]
    .filter((place) => !named.some((path) => isSamePath(path, place)))
    .map((path) => ({ path, kind }));
  return [...told, ...others];
}

function readPath(call: CallRecord, input: ItemArgs): string {
  return firstText(input, PATH_KEYS) ?? call.locations[0] ?? "";
}

const TextsSchema = z.union([
  z.string().transform((text) => [text]),
  z.array(z.string()),
]);
const SEARCHED_TEXT_KEYS: ReadonlySet<string> = new Set(["pattern", "query"]);

/**
 * Every path and file-name glob a read or a search names, in its arguments or
 * among the places it says it works in. The text a search looks for inside
 * files is not one. Empty for a call of another kind.
 */
export function readTargetsOf(call: CallRecord): string[] {
  if (call.kind !== "read" && call.kind !== "search") return [];
  const input = itemArgs(call.rawInput ?? {});
  const searchesText = searchScopeOf(call) === "contents";
  const named = Object.entries(input)
    .filter(([key]) => !searchesText || !SEARCHED_TEXT_KEYS.has(key))
    .flatMap(([, value]) => TextsSchema.safeParse(value).data ?? []);
  return [...call.locations, ...named].filter((text) => text !== "");
}

const FOLDER_LISTING_TITLE = /\b(ls|list|tree)\b/i;
const NAME_SEARCH_TITLE = /\b(glob|find|file)\b/i;

function searchScopeOf(call: CallRecord): "folder" | "names" | "contents" {
  if (FOLDER_LISTING_TITLE.test(call.title)) return "folder";
  return NAME_SEARCH_TITLE.test(call.title) ? "names" : "contents";
}

function searchArgs(call: CallRecord, input: ItemArgs): JsonValue {
  return {
    scope: searchScopeOf(call),
    pattern: textArg(input, "pattern") || textArg(input, "query"),
    path: firstText(input, PATH_KEYS) ?? call.locations[0] ?? "",
  };
}

function genericName(call: CallRecord): string {
  if (call.title !== "") return call.title;
  return call.kind;
}

/**
 * What the agent says of an MCP call it names in `_meta`: its arguments, or
 * the title that spells them when it sends none.
 */
function namedMcpArgs(call: CallRecord): JsonValue {
  return call.rawInput ?? { call: call.title };
}

/**
 * The name and arguments a call is reported under. An MCP call named in
 * `_meta` goes by that name, whatever its title says. Else the kind the agent
 * gave decides, and a kind no item type describes keeps the agent's own title. A
 * call the agent files under no kind, or under `other`, whose title names a
 * tool of one of the chat's own MCP servers is an MCP call: a call of any
 * other kind is what that kind says, whatever its title starts with.
 */
export function describeCall(call: CallRecord): DescribedCall {
  if (call.namedMcpCall !== undefined) {
    const { server, tool } = call.namedMcpCall;
    return { toolName: mcpToolName(server, tool), args: namedMcpArgs(call) };
  }
  const input = itemArgs(call.rawInput ?? {});
  const mcp = call.kind === "other" ? firstPartyMcpCall(call) : undefined;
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
        args: { changes: changesOf(call, input, call.kind) },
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
