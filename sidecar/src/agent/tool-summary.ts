import {
  SUMMARY_LABELS,
  SUMMARY_MAX_DETAIL_CHARS,
  SUMMARY_TRUNCATE_SUFFIX,
} from "../constants/tool-summary.js";
import type { ToolItem, ToolItemOf } from "../protocol/tool-items.js";

function shorten(value: string): string {
  if (value.length <= SUMMARY_MAX_DETAIL_CHARS) return value;
  const sliceEnd = SUMMARY_MAX_DETAIL_CHARS - SUMMARY_TRUNCATE_SUFFIX.length;
  return `${value.slice(0, sliceEnd)}${SUMMARY_TRUNCATE_SUFFIX}`;
}

function pathSummary(label: string, path: string): string {
  const display = path.length > 0 ? path : SUMMARY_LABELS.UNKNOWN_PATH;
  return `${label}: ${shorten(display)}`;
}

/** A write or an edit of the first file; a notebook edit has no label of its own. */
function fileChangeSummary(
  item: ToolItemOf<"file_change">,
): string | undefined {
  const [change] = item.changes;
  if (change === undefined) return pathSummary(SUMMARY_LABELS.EDIT, "");
  switch (change.edit.type) {
    case "write":
      return pathSummary(SUMMARY_LABELS.WRITE, change.path);
    case "replace":
    case "patch":
      return pathSummary(SUMMARY_LABELS.EDIT, change.path);
    case "notebook":
      return undefined;
  }
}

function searchSummary(item: ToolItemOf<"file_search">): string | undefined {
  switch (item.scope) {
    case "names":
      return `${SUMMARY_LABELS.GLOB}: ${shorten(item.pattern)}`;
    case "contents":
      return `${SUMMARY_LABELS.GREP}: ${shorten(item.pattern)}`;
    case "folder":
      return undefined;
  }
}

function detailOf(item: ToolItem): string | undefined {
  switch (item.type) {
    case "command":
      return `${SUMMARY_LABELS.BASH}: ${shorten(item.command)}`;
    case "file_change":
      return fileChangeSummary(item);
    case "file_read":
      return pathSummary(SUMMARY_LABELS.READ, item.path);
    case "file_search":
      return searchSummary(item);
    default:
      return undefined;
  }
}

/**
 * The one line an approval card and the audit say about a call: the command,
 * the file written, edited or read, or the pattern searched for. Any other
 * call is named by the tool the provider called it.
 */
export function buildToolSummary(toolName: string, item: ToolItem): string {
  return detailOf(item) ?? `${SUMMARY_LABELS.GENERIC_PREFIX}: ${toolName}`;
}
