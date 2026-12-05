import { bareToolName, mcpToolName } from "../agent/tool-items.js";
import type { ToolItem, ToolItemOf } from "../protocol/tool-items.js";

/**
 * What a call does, as the Activity table, its Tool filter and the metrics
 * name it, the same for every provider: the chat's verb for a built-in item.
 */
const ACTIVITY_ITEM_TOOLS = {
  READ_FILE: "read_file",
  WRITE_FILE: "write_file",
  EDIT_FILE: "edit_file",
  EDIT_NOTEBOOK: "edit_notebook",
  RUN_COMMAND: "run_command",
  FIND_FILES: "find_files",
  SEARCH_CODE: "search_code",
  LIST_FOLDER: "list_folder",
  FETCH_URL: "fetch_url",
  SEARCH_WEB: "search_web",
  UPDATE_STEPS: "update_steps",
  DELEGATE: "delegate",
  PROPOSE_PLAN: "propose_plan",
  USE_SKILL: "use_skill",
  SEARCH_TOOLS: "search_tools",
} as const;

function fileChangeTool(item: ToolItemOf<"file_change">): string {
  switch (item.changes.at(0)?.edit.type) {
    case "write":
      return ACTIVITY_ITEM_TOOLS.WRITE_FILE;
    case "notebook":
      return ACTIVITY_ITEM_TOOLS.EDIT_NOTEBOOK;
    default:
      return ACTIVITY_ITEM_TOOLS.EDIT_FILE;
  }
}

function fileSearchTool(item: ToolItemOf<"file_search">): string {
  switch (item.scope) {
    case "names":
      return ACTIVITY_ITEM_TOOLS.FIND_FILES;
    case "contents":
      return ACTIVITY_ITEM_TOOLS.SEARCH_CODE;
    case "folder":
      return ACTIVITY_ITEM_TOOLS.LIST_FOLDER;
  }
}

/**
 * The tool an activity row names: a built-in item by what it does, an MCP
 * tool by its own name (the server kept for a third-party one), and any other
 * call by the name its provider gave it.
 */
export function activityTool(item: ToolItem): string {
  switch (item.type) {
    case "command":
      return ACTIVITY_ITEM_TOOLS.RUN_COMMAND;
    case "file_change":
      return fileChangeTool(item);
    case "file_read":
      return ACTIVITY_ITEM_TOOLS.READ_FILE;
    case "file_search":
      return fileSearchTool(item);
    case "web_search":
      return ACTIVITY_ITEM_TOOLS.SEARCH_WEB;
    case "web_fetch":
      return ACTIVITY_ITEM_TOOLS.FETCH_URL;
    case "todo":
      return ACTIVITY_ITEM_TOOLS.UPDATE_STEPS;
    case "plan":
      return ACTIVITY_ITEM_TOOLS.PROPOSE_PLAN;
    case "subagent":
      return ACTIVITY_ITEM_TOOLS.DELEGATE;
    case "skill":
      return ACTIVITY_ITEM_TOOLS.USE_SKILL;
    case "tool_search":
      return ACTIVITY_ITEM_TOOLS.SEARCH_TOOLS;
    case "mcp_tool":
      return bareToolName(mcpToolName(item.server, item.tool));
    case "tool":
      return item.name;
  }
}
