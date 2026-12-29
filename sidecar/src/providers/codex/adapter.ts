import { z } from "zod";
import type { RunnerEvent } from "../../agent/runner-events.js";
import { mcpToolName } from "../../agent/tool-items.js";
import {
  CODEX_ACTIVITY_BY_METHOD,
  CODEX_TURN_FAILED_MESSAGE,
} from "../../constants/codex.js";
import { type JsonValue, JsonValueSchema } from "../../protocol/json.js";
import { toolItemOf } from "../tool-items.js";
import type { JsonRpcNotification } from "../json-rpc.js";
import { CODEX_TOOL_NAMES } from "./tool-items.js";

const CALL_ID_INDEX_SEPARATOR = ":";
const FAILED_ITEM_STATUSES = ["failed", "declined"];
const INTERRUPTED_RESULT = "interrupted";
const ITEM_METHODS = ["item/started", "item/completed"];

const commandExecutionItemSchema = z.object({
  type: z.literal("commandExecution"),
  id: z.string(),
  command: z.string(),
  status: z.string(),
  aggregatedOutput: z.string().nullish(),
  exitCode: z.number().nullish(),
});

const fileChangeItemSchema = z.object({
  type: z.literal("fileChange"),
  id: z.string(),
  changes: z.array(
    z.object({
      path: z.string(),
      kind: z.object({
        type: z.string(),
        move_path: z.string().nullish(),
      }),
      diff: z.string(),
    }),
  ),
  status: z.string(),
});

const mcpToolCallItemSchema = z.object({
  type: z.literal("mcpToolCall"),
  id: z.string(),
  server: z.string(),
  tool: z.string(),
  status: z.string(),
  arguments: JsonValueSchema.optional(),
  result: JsonValueSchema.optional(),
  error: JsonValueSchema.optional(),
});

const agentMessageItemSchema = z.object({
  type: z.literal("agentMessage"),
  id: z.string(),
  text: z.string(),
});

/**
 * The plan Codex proposes in its plan mode, cut out of the agent's message. It
 * completes before the message that introduces it, so the turn's end shows it.
 */
const planItemSchema = z.object({
  type: z.literal("plan"),
  id: z.string(),
  text: z.string(),
});

const startedParamsSchema = z.object({
  item: z.discriminatedUnion("type", [
    commandExecutionItemSchema,
    fileChangeItemSchema,
    mcpToolCallItemSchema,
  ]),
});

const completedParamsSchema = z.object({
  item: z.discriminatedUnion("type", [
    commandExecutionItemSchema,
    fileChangeItemSchema,
    mcpToolCallItemSchema,
    agentMessageItemSchema,
    planItemSchema,
  ]),
});

const planUpdatedParamsSchema = z.object({
  plan: z.array(z.object({ step: z.string(), status: z.string() })).optional(),
});

const agentMessageDeltaParamsSchema = z.object({
  delta: z.string().optional(),
});

const turnCompletedParamsSchema = z.object({
  turn: z
    .object({
      status: z.string().optional(),
      error: z.object({ message: z.string() }).nullish(),
    })
    .optional(),
});

type CommandExecutionItem = z.infer<typeof commandExecutionItemSchema>;
type FileChangeItem = z.infer<typeof fileChangeItemSchema>;
type McpToolCallItem = z.infer<typeof mcpToolCallItemSchema>;
type TurnCompletedParams = z.infer<typeof turnCompletedParamsSchema>;
type AgentMessageItem = z.infer<typeof agentMessageItemSchema>;
type PlanItem = z.infer<typeof planItemSchema>;
type StartedItem = z.infer<typeof startedParamsSchema>["item"];
type CompletedItem = z.infer<typeof completedParamsSchema>["item"];

/** An MCP tool call Codex has started and not completed yet. */
export interface CodexMcpCall {
  id: string;
  server: string;
  tool: string;
  arguments: JsonValue;
}

/** One file of a pending Codex patch, as its approval card shows it. */
export interface CodexFileChange {
  path: string;
  kind: string;
  diff: string;
  /** Where an update moves the file to, when it moves it. */
  movePath?: string;
}

export interface CodexAdapter {
  /**
   * Runner events produced by one app-server notification. A sub-agent runs on
   * a thread of its own and reports there: its calls belong to the turn, but
   * its text and the end of its turn do not.
   */
  handle(
    notification: JsonRpcNotification,
    isFromSubAgent?: boolean,
  ): RunnerEvent[];
  /**
   * Paths a pending file change touches. A fileChange approval request carries
   * only an itemId, while the item/started that precedes it carries the paths,
   * so the permission prompt reads them from here.
   */
  getChangedPaths(itemId: string): string[];
  /** The files of a pending patch with their diffs, for the approval card. */
  getChanges(itemId: string): CodexFileChange[];
  /**
   * MCP calls in flight. An elicitation names the server and the arguments
   * but not the tool, while the item/started that precedes it names all three.
   */
  pendingMcpCalls(): CodexMcpCall[];
}

function toolUse(
  callId: string,
  toolName: string,
  args: JsonValue,
): RunnerEvent {
  return {
    type: "tool_use",
    callId,
    toolName,
    args,
    item: toolItemOf(toolName, args),
  };
}

function toolResult(
  callId: string,
  result: JsonValue | undefined,
  isError: boolean,
): RunnerEvent {
  return { type: "tool_result", callId, result, isError };
}

function isFailure(status: string): boolean {
  return FAILED_ITEM_STATUSES.includes(status);
}

function toMcpCall(item: McpToolCallItem): CodexMcpCall {
  const { id, server, tool } = item;
  return { id, server, tool, arguments: item.arguments ?? null };
}

/** The arguments of the call one change of a patch is reported as. */
function changeArgs(change: FileChangeItem["changes"][number]): JsonValue {
  const args = { path: change.path, kind: change.kind.type };
  const movePath = change.kind.move_path ?? undefined;
  return movePath === undefined ? args : { ...args, move_path: movePath };
}

export function changeCallId(itemId: string, index: number): string {
  return `${itemId}${CALL_ID_INDEX_SEPARATOR}${index}`;
}

/**
 * The plan turned into one synthetic `turnPlan` call. `seq` only has to be
 * unique within the conversation, so the count of open calls serves. The
 * tool_use and its result are emitted back to back: a synthetic tool_use with
 * no result would suspend the inactivity timer for good.
 */
function planUpdatedEvents(
  params: z.infer<typeof planUpdatedParamsSchema>,
  seq: number,
): RunnerEvent[] {
  const plan = (params.plan ?? []).map(({ step, status }) => ({
    step,
    status,
  }));
  const callId = `${CODEX_TOOL_NAMES.PLAN}${CALL_ID_INDEX_SEPARATOR}${seq}`;
  return [
    toolUse(callId, CODEX_TOOL_NAMES.PLAN, { plan }),
    toolResult(callId, null, false),
  ];
}

/** The plan as the call the chat draws as its card. */
function proposedPlanEvents(item: PlanItem | undefined): RunnerEvent[] {
  if (item === undefined || item.text === "") return [];
  return [
    toolUse(item.id, CODEX_TOOL_NAMES.PROPOSED_PLAN, { plan: item.text }),
    toolResult(item.id, null, false),
  ];
}

function activityEvents(method: string): RunnerEvent[] {
  const kind = CODEX_ACTIVITY_BY_METHOD.get(method);
  if (kind === undefined) return [];
  return [{ type: "activity", kind }];
}

function agentMessageDeltaEvents(
  params: z.infer<typeof agentMessageDeltaParamsSchema>,
): RunnerEvent[] {
  const delta = params.delta ?? "";
  if (delta === "") return [];
  return [{ type: "assistant_text_delta", text: delta }];
}

function completeAgentMessage(item: AgentMessageItem): RunnerEvent[] {
  if (item.text === "") return [];
  return [{ type: "assistant_text", text: item.text }];
}

function turnEndEvents({ turn }: TurnCompletedParams): RunnerEvent[] {
  if (turn?.status !== "failed") return [{ type: "done" }];
  const message = turn.error?.message ?? CODEX_TURN_FAILED_MESSAGE;
  return [{ type: "error", message }, { type: "done" }];
}

/** Whether a notification reports a tool call, and not text or a turn. */
function isCallNotification(notification: JsonRpcNotification): boolean {
  if (!ITEM_METHODS.includes(notification.method)) return false;
  return startedParamsSchema.safeParse(notification.params).success;
}

/** What a notification yields without touching the call ledger. */
function statelessEvents(notification: JsonRpcNotification): RunnerEvent[] {
  if (notification.method !== "item/agentMessage/delta") {
    return activityEvents(notification.method);
  }
  const parsed = agentMessageDeltaParamsSchema.safeParse(notification.params);
  return parsed.success ? agentMessageDeltaEvents(parsed.data) : [];
}

/**
 * Pairing ledger for the tool calls the adapter synthesizes. Insertion-ordered
 * and the sole source of truth: every emitted tool_use is closed from here, so
 * a tool_result can never go missing and leave the session's outstanding-tool
 * counter stuck.
 */
function createCallTracker() {
  const openCallIds = new Set<string>();

  function open(
    callId: string,
    toolName: string,
    args: JsonValue,
  ): RunnerEvent {
    openCallIds.add(callId);
    return toolUse(callId, toolName, args);
  }

  function close(
    callId: string,
    result: JsonValue | undefined,
    isError: boolean,
  ): RunnerEvent[] {
    if (!openCallIds.delete(callId)) return [];
    return [toolResult(callId, result, isError)];
  }

  function closeMatching(
    itemId: string,
    result: JsonValue | undefined,
    isError: boolean,
  ): RunnerEvent[] {
    const prefix = `${itemId}${CALL_ID_INDEX_SEPARATOR}`;
    return [...openCallIds]
      .filter((callId) => callId === itemId || callId.startsWith(prefix))
      .flatMap((callId) => close(callId, result, isError));
  }

  return { openCallIds, open, close, closeMatching };
}

export function createCodexAdapter(): CodexAdapter {
  const { openCallIds, open, close, closeMatching } = createCallTracker();
  const changesByItemId = new Map<string, CodexFileChange[]>();
  const mcpCallsById = new Map<string, CodexMcpCall>();
  let proposedPlan: PlanItem | undefined;

  function startCommand(item: CommandExecutionItem): RunnerEvent[] {
    return [open(item.id, CODEX_TOOL_NAMES.COMMAND, { command: item.command })];
  }

  function startFileChange(item: FileChangeItem): RunnerEvent[] {
    changesByItemId.set(
      item.id,
      item.changes.map((change) => ({
        path: change.path,
        kind: change.kind.type,
        diff: change.diff,
        movePath: change.kind.move_path ?? undefined,
      })),
    );
    return item.changes.map((change, index) =>
      open(
        changeCallId(item.id, index),
        CODEX_TOOL_NAMES.FILE_CHANGE,
        changeArgs(change),
      ),
    );
  }

  function startMcpToolCall(item: McpToolCallItem): RunnerEvent[] {
    const call = toMcpCall(item);
    mcpCallsById.set(call.id, call);
    return [open(call.id, mcpToolName(call.server, call.tool), call.arguments)];
  }

  function completeCommand(item: CommandExecutionItem): RunnerEvent[] {
    return close(
      item.id,
      { output: item.aggregatedOutput, exitCode: item.exitCode },
      isFailure(item.status),
    );
  }

  function completeFileChange(item: FileChangeItem): RunnerEvent[] {
    const failed = isFailure(item.status);
    const paired = item.changes.flatMap((change, index) =>
      close(changeCallId(item.id, index), { diff: change.diff }, failed),
    );
    return [...paired, ...closeMatching(item.id, null, failed)];
  }

  function completeMcpToolCall(item: McpToolCallItem): RunnerEvent[] {
    mcpCallsById.delete(item.id);
    const failed = item.error !== null || isFailure(item.status);
    return close(item.id, item.error ?? item.result, failed);
  }

  function startItem(item: StartedItem): RunnerEvent[] {
    switch (item.type) {
      case "commandExecution":
        return startCommand(item);
      case "fileChange":
        return startFileChange(item);
      case "mcpToolCall":
        return startMcpToolCall(item);
    }
  }

  function completeItem(item: CompletedItem): RunnerEvent[] {
    switch (item.type) {
      case "commandExecution":
        return completeCommand(item);
      case "fileChange":
        return completeFileChange(item);
      case "mcpToolCall":
        return completeMcpToolCall(item);
      case "agentMessage":
        return completeAgentMessage(item);
      case "plan":
        proposedPlan = item;
        return [];
    }
  }

  function handleTurnCompleted(params: TurnCompletedParams): RunnerEvent[] {
    mcpCallsById.clear();
    const plan = proposedPlanEvents(proposedPlan);
    proposedPlan = undefined;
    const orphans = [...openCallIds]
      .flatMap((callId) => close(callId, INTERRUPTED_RESULT, true))
      .map((event) => ({ ...event, isStopped: true }));
    return [...orphans, ...plan, ...turnEndEvents(params)];
  }

  return {
    getChangedPaths: (itemId) =>
      (changesByItemId.get(itemId) ?? []).map((change) => change.path),
    getChanges: (itemId) => changesByItemId.get(itemId) ?? [],
    pendingMcpCalls: () => [...mcpCallsById.values()],
    handle(notification, isFromSubAgent = false) {
      if (isFromSubAgent && !isCallNotification(notification)) return [];
      switch (notification.method) {
        case "item/started": {
          const parsed = startedParamsSchema.safeParse(notification.params);
          return parsed.success ? startItem(parsed.data.item) : [];
        }
        case "item/completed": {
          const parsed = completedParamsSchema.safeParse(notification.params);
          return parsed.success ? completeItem(parsed.data.item) : [];
        }
        case "turn/plan/updated": {
          const parsed = planUpdatedParamsSchema.safeParse(notification.params);
          return parsed.success
            ? planUpdatedEvents(parsed.data, openCallIds.size)
            : [];
        }
        case "turn/completed":
          return handleTurnCompleted(
            turnCompletedParamsSchema.safeParse(notification.params).data ?? {},
          );
        default:
          return statelessEvents(notification);
      }
    },
  };
}
