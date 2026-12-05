import { isAbsolute } from "node:path";
import { projectRelative, readStringArg } from "../agent/edit-targets.js";
import { editedPaths } from "../agent/item-kinds.js";
import { type JsonValue, JsonValueSchema } from "../protocol/json.js";
import type { ToolItem } from "../protocol/tool-items.js";
import type { ItemArgs } from "../agent/tool-items.js";
import { toolItemOf } from "../providers/tool-items.js";

/** Argument keys naming what an MCP or generic tool acts on, most telling first. */
const TARGET_KEYS: readonly string[] = [
  "file_path",
  "notebook_path",
  "command",
  "url",
  "pageRef",
  "ref",
  "path",
  "query",
  "page",
  "pattern",
  "name",
  "skill",
  "target",
];
const MAX_TARGET_CHARS = 200;
const ELLIPSIS = "…";

export function parseArgs(content: string): JsonValue {
  try {
    return JsonValueSchema.parse(JSON.parse(content));
  } catch {
    return content;
  }
}

/** What a stored call does: its provider's name and arguments, read back as an item. */
export function storedToolItem(toolName: string, content: string): ToolItem {
  return toolItemOf(toolName, parseArgs(content));
}

function shorten(text: string): string {
  const oneLine = text.replaceAll(/\s+/g, " ").trim();
  if (oneLine.length <= MAX_TARGET_CHARS) return oneLine;
  return `${oneLine.slice(0, MAX_TARGET_CHARS - 1)}${ELLIPSIS}`;
}

function displayPath(value: string, root: string): string {
  return isAbsolute(value) ? projectRelative(root, value) : value;
}

/** The first argument of an MCP or generic tool that names what it acts on. */
function argumentTarget(args: ItemArgs): string {
  return (
    TARGET_KEYS.map((key) => readStringArg(args, key) ?? "").find(
      (value) => value !== "",
    ) ?? ""
  );
}

function itemTarget(item: ToolItem): string {
  switch (item.type) {
    case "file_change":
      return editedPaths(item)[0] ?? "";
    case "command":
      return item.command;
    case "file_read":
      return item.path;
    case "file_search":
      return item.path === "" ? item.pattern : item.path;
    case "web_fetch":
      return item.url;
    case "web_search":
    case "tool_search":
      return item.query;
    case "skill":
      return item.name;
    case "todo":
    case "plan":
    case "subagent":
      return "";
    case "mcp_tool":
    case "tool":
      return argumentTarget(item.args);
  }
}

/**
 * What a call acts on, in a few words: the first file it changes, the
 * command it runs, the file, folder, URL or query it reads, or the first
 * argument of an MCP tool that names a page, a table or a path.
 */
export function activityTarget(item: ToolItem, root: string): string {
  return shorten(displayPath(itemTarget(item), root));
}
