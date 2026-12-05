import { isAbsolute } from "node:path";
import {
  projectRelative,
  readStringArg,
  type ToolArgs,
} from "../agent/edit-targets.js";
import { editedPaths } from "../agent/item-kinds.js";
import { type JsonValue, JsonValueSchema } from "../protocol/json.js";
import type { ToolItem } from "../protocol/tool-items.js";
import { toolItemOf } from "../providers/tool-items.js";

/** Argument keys naming what a call acts on, most telling first. */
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

/**
 * What a call acts on, in a few words: the first file it changes, else the
 * first argument of a command, a page or a URL that names it.
 */
export function activityTarget(
  item: ToolItem,
  args: ToolArgs,
  root: string,
): string {
  const [changed] = editedPaths(item);
  if (changed !== undefined) return shorten(displayPath(changed, root));
  for (const key of TARGET_KEYS) {
    const value = readStringArg(args, key);
    if (value !== undefined && value !== "") {
      return shorten(displayPath(value, root));
    }
  }
  return "";
}
