import { z } from "zod";
import {
  DMS_MCP_TOOL_NAME_PREFIX,
  MCP_TOOL_NAME_PREFIX,
} from "../constants/mcp.js";
import { type JsonValue, JsonValueSchema } from "../protocol/json.js";
import type { ToolItemOf } from "../protocol/tool-items.js";

const MCP_NAME_PREFIX = "mcp__";
const MCP_NAME_SEPARATOR = "__";

/** A call to an MCP tool, from any server. */
export type McpToolItem = ToolItemOf<"mcp_tool">;

const FIRST_PARTY_MCP_PREFIXES = [
  MCP_TOOL_NAME_PREFIX,
  DMS_MCP_TOOL_NAME_PREFIX,
] as const;

/**
 * The tool's own name for display, without the `mcp__dms-assistant__` or
 * `mcp__dms__` prefix the agent sees. Any other name stays as it is.
 */
export function bareToolName(toolName: string): string {
  const prefix = FIRST_PARTY_MCP_PREFIXES.find((candidate) =>
    toolName.startsWith(candidate),
  );
  return prefix === undefined ? toolName : toolName.slice(prefix.length);
}

/** A call's arguments keyed by name. */
export type ItemArgs = Record<string, JsonValue>;

const ItemArgsSchema: z.ZodType<ItemArgs> = z
  .record(z.string(), JsonValueSchema)
  .catch({});

/** The arguments a call carries, empty when it sent anything but an object. */
export function itemArgs(args: JsonValue): ItemArgs {
  return ItemArgsSchema.parse(args);
}

const TextSchema = z.string();

/** The string argument `key`, empty when it is absent or not a string. */
export function textArg(args: ItemArgs, key: string): string {
  if (!Object.hasOwn(args, key)) return "";
  return TextSchema.safeParse(args[key]).data ?? "";
}

/** The first of `keys` that names a non-empty string, empty when none does. */
export function firstTextArg(args: ItemArgs, keys: readonly string[]): string {
  return (
    keys.map((key) => textArg(args, key)).find((value) => value !== "") ?? ""
  );
}

/** The name an MCP tool carries on every provider: `mcp__<server>__<tool>`. */
export function mcpToolName(server: string, tool: string): string {
  return `${MCP_NAME_PREFIX}${server}${MCP_NAME_SEPARATOR}${tool}`;
}

/** A call to `mcp__<server>__<tool>` as an MCP item; undefined for any other name. */
export function mcpToolItem(
  name: string,
  args: JsonValue,
): McpToolItem | undefined {
  if (!name.startsWith(MCP_NAME_PREFIX)) return undefined;
  const qualified = name.slice(MCP_NAME_PREFIX.length);
  const separator = qualified.indexOf(MCP_NAME_SEPARATOR);
  if (separator <= 0) return undefined;
  return {
    type: "mcp_tool",
    server: qualified.slice(0, separator),
    tool: qualified.slice(separator + MCP_NAME_SEPARATOR.length),
    args: itemArgs(args),
  };
}

/** A call no item type describes further, named as its provider named it. */
export function genericToolItem(
  name: string,
  args: JsonValue,
): ToolItemOf<"tool"> {
  return { type: "tool", name, args: itemArgs(args) };
}
