import type {
  RunnerToolResult,
  RunnerToolUse,
} from "../agent/runner-events.js";
import {
  bareFirstPartyToolItem,
  genericToolItem,
  loadSkillItem,
  mcpToolItem,
} from "../agent/tool-items.js";
import { type JsonValue, JsonValueSchema } from "../protocol/json.js";
import type { ToolItem } from "../protocol/tool-items.js";
import { acpToolItem } from "./acp/tool-items.js";
import { claudeToolItem } from "./claude/tool-items.js";
import { codexToolItem } from "./codex/tool-items.js";

/**
 * What a call does, read from the name and arguments its provider gave it:
 * MCP tools first, the same on every provider, by their qualified name or the
 * bare name of a first-party tool, then the built-in calls each adapter
 * reports under names of its own. A transcript keeps the provider's
 * name and arguments, so the item of a stored call is read back through here.
 */
export function toolItemOf(name: string, args: JsonValue): ToolItem {
  return (
    loadSkillItem(name, args) ??
    mcpToolItem(name, args) ??
    bareFirstPartyToolItem(name, args) ??
    claudeToolItem(name, args) ??
    codexToolItem(name, args) ??
    acpToolItem(name, args) ??
    genericToolItem(name, args)
  );
}

const NO_ARGS: JsonValue = {};

/**
 * `toolItemOf` for arguments that arrive untyped, such as the SDK's tool input
 * or a stored approval's: arguments that are not JSON count as none.
 */
export function toolItemOfInput(name: string, input: unknown): ToolItem {
  return toolItemOf(name, JsonValueSchema.catch(NO_ARGS).parse(input));
}

const INTERRUPTED_TOOL_RESULT = "interrupted";

export function toolUseEvent(
  callId: string,
  toolName: string,
  args: JsonValue,
): RunnerToolUse {
  return {
    type: "tool_use",
    callId,
    toolName,
    args,
    item: toolItemOf(toolName, args),
  };
}

export function toolResultEvent(
  callId: string,
  result: RunnerToolResult["result"],
  isError: boolean,
): RunnerToolResult {
  return { type: "tool_result", callId, result, isError };
}

export function stoppedToolResult(callId: string): RunnerToolResult {
  return {
    ...toolResultEvent(callId, INTERRUPTED_TOOL_RESULT, true),
    isStopped: true,
  };
}
