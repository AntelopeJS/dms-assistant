import type { ACTIVITY_KINDS } from "../constants/agent.js";
import type { TurnErrorCode } from "../constants/analyst.js";
import type { JsonValue } from "../protocol/json.js";
import type { ToolItem } from "../protocol/tool-items.js";

export type ActivityKind = (typeof ACTIVITY_KINDS)[number];

export interface RunnerAssistantText {
  type: "assistant_text";
  text: string;
}

export interface RunnerAssistantTextDelta {
  type: "assistant_text_delta";
  text: string;
}

/**
 * A tool call the provider is running. `toolName` and `args` are the
 * provider's own and are what a transcript keeps; `item` is what the call does.
 */
export interface RunnerToolUse {
  type: "tool_use";
  callId: string;
  toolName: string;
  args: JsonValue;
  item: ToolItem;
}

export interface RunnerToolResult {
  type: "tool_result";
  callId: string;
  result: unknown;
  isError: boolean;
  /** The call was cut short by an interrupted turn, not failed by the tool. */
  isStopped?: boolean;
}

interface RunnerDone {
  type: "done";
}

export interface RunnerError {
  type: "error";
  message: string;
  isRetryable?: boolean;
  /** Set on a refusal the chat words itself, see `TURN_ERROR_CODES`. */
  code?: TurnErrorCode;
}

/**
 * The provider is working without anything to show yet: thinking, composing a
 * tool call, running a tool, compacting, retrying. It keeps the turn alive and
 * tells the user what is going on, and is never persisted. `item` names the
 * tool being composed or run, with no arguments yet; `detail` is the retry
 * attempt's own text.
 */
export interface RunnerActivity {
  type: "activity";
  kind: ActivityKind;
  detail?: string;
  item?: ToolItem;
}

export type RunnerEvent =
  | RunnerAssistantText
  | RunnerAssistantTextDelta
  | RunnerToolUse
  | RunnerToolResult
  | RunnerDone
  | RunnerError
  | RunnerActivity;
