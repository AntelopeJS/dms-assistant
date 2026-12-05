import type { PermissionRequest } from "../../src/agent/permission-bus.js";
import type { RunnerToolUse } from "../../src/agent/runner-events.js";
import type { ItemArgs, McpToolItem } from "../../src/agent/tool-items.js";
import { mcpToolItem } from "../../src/agent/tool-items.js";
import type { JsonValue } from "../../src/protocol/json.js";
import { toolItemOf } from "../../src/providers/tool-items.js";

/** A tool call the provider reports, with the item its name and arguments make. */
export function toolUse(
  callId: string,
  toolName: string,
  args: JsonValue = {},
): RunnerToolUse {
  return {
    type: "tool_use",
    callId,
    toolName,
    args,
    item: toolItemOf(toolName, args),
  };
}

/** A call to the MCP tool `toolName`, which must be named `mcp__<server>__<tool>`. */
export function mcpCall(toolName: string, args: ItemArgs = {}): McpToolItem {
  const item = mcpToolItem(toolName, args);
  if (item === undefined) throw new Error(`${toolName} is not an MCP tool`);
  return item;
}

/** A permission request for the call `toolName` makes with `args`. */
export function requestFor(
  conversationId: string,
  toolName: string,
  args: JsonValue,
  callId?: string,
): PermissionRequest {
  return {
    conversationId,
    toolName,
    args,
    item: toolItemOf(toolName, args),
    callId,
  };
}
