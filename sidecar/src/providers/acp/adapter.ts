import type {
  RunnerEvent,
  RunnerToolResult,
} from "../../agent/runner-events.js";
import type { JsonValue } from "../../protocol/json.js";
import { toolItemOf } from "../tool-items.js";
import {
  type CallRecord,
  type DescribedCall,
  describeCall,
  mergeCall,
  openCall,
  resultOf,
} from "./call-description.js";
import type {
  SessionUpdate,
  ToolCallFields,
  ToolCallStatus,
} from "./schemas.js";

const INTERRUPTED_RESULT = "interrupted";

/**
 * Where a tool call stands: `pending` while the agent composes it, `announced`
 * once the chat has been told what it does, `ended` once the chat has its
 * result. A call only moves forward, so the chat sees at most one `tool_use`
 * and one `tool_result` of it, in that order.
 */
type CallPhase = "pending" | "announced" | "ended";

const PHASE_ORDER: readonly CallPhase[] = ["pending", "announced", "ended"];

/** The phase a status of the protocol puts a call in. */
const PHASE_OF_STATUS: Record<ToolCallStatus, CallPhase> = {
  pending: "pending",
  in_progress: "announced",
  completed: "ended",
  failed: "ended",
};

type TrackedCall =
  | { phase: "pending"; record: CallRecord }
  | { phase: "announced"; record: CallRecord; described: DescribedCall }
  | { phase: "ended"; record: CallRecord };

/** A call as the permission handler reads it: the name and arguments the chat knows it by. */
export interface AnnouncedCall extends DescribedCall {
  callId: string;
}

export interface AcpAdapter {
  /** Runner events produced by one `session/update`. */
  handleUpdate(update: SessionUpdate): RunnerEvent[];
  /**
   * The agent asks permission for a call: the call is announced, if it has not
   * been, so the person is asked about a call the chat shows.
   */
  nameCall(fields: ToolCallFields): {
    events: RunnerEvent[];
    call: AnnouncedCall;
  };
  /**
   * The turn is over: every call still running ends as stopped, and the
   * calls the adapter holds are dropped.
   */
  finishTurn(): RunnerEvent[];
  /** Whether the conversation was compacted since this was last asked, so the agent has lost the project prompt. */
  takeCompaction(): boolean;
}

function rankOf(phase: CallPhase): number {
  return PHASE_ORDER.indexOf(phase);
}

function toolUse(call: DescribedCall & { callId: string }): RunnerEvent {
  return {
    type: "tool_use",
    callId: call.callId,
    toolName: call.toolName,
    args: call.args,
    item: toolItemOf(call.toolName, call.args),
  };
}

function toolResult(
  callId: string,
  result: JsonValue,
  isError: boolean,
): RunnerToolResult {
  return { type: "tool_result", callId, result, isError };
}

interface Step {
  next: TrackedCall;
  events: RunnerEvent[];
}

function announce(call: TrackedCall & { phase: "pending" }): Step {
  const described = describeCall(call.record);
  return {
    next: { phase: "announced", record: call.record, described },
    events: [toolUse({ callId: call.record.id, ...described })],
  };
}

function end(call: TrackedCall & { phase: "announced" }): Step {
  const { record } = call;
  return {
    next: { phase: "ended", record },
    events: [
      toolResult(record.id, resultOf(record), record.status === "failed"),
    ],
  };
}

function withRecord(call: TrackedCall, record: CallRecord): TrackedCall {
  return { ...call, record };
}

/**
 * Moves a call forward to `reached`, announcing it on the way when it has not
 * been, and never backward.
 */
function advance(
  call: TrackedCall,
  record: CallRecord,
  reached: CallPhase,
): Step {
  let current = withRecord(call, record);
  const events: RunnerEvent[] = [];
  if (current.phase === "pending" && rankOf(reached) >= rankOf("announced")) {
    const step = announce(current);
    current = step.next;
    events.push(...step.events);
  }
  if (current.phase === "announced" && rankOf(reached) >= rankOf("ended")) {
    const step = end(current);
    current = step.next;
    events.push(...step.events);
  }
  return { next: current, events };
}

function stoppedResult(
  call: TrackedCall & { phase: "announced" },
): RunnerEvent {
  return {
    ...toolResult(call.record.id, INTERRUPTED_RESULT, true),
    isStopped: true,
  };
}

/** What a call being composed shows the chat: its name, with no arguments yet. */
function composing(record: CallRecord): RunnerEvent {
  const { toolName } = describeCall({ ...record, rawInput: undefined });
  return { type: "activity", kind: "tool", item: toolItemOf(toolName, {}) };
}

/**
 * Turns the agent's `session/update` notifications into the events a turn is
 * made of. Each tool call is followed by id through its phases; message and
 * thought chunks are stateless.
 */
export function createAcpAdapter(): AcpAdapter {
  const calls = new Map<string, TrackedCall>();
  let isCompacted = false;

  function track(fields: ToolCallFields, floor: CallPhase): Step {
    const known = calls.get(fields.toolCallId);
    const record =
      known === undefined ? openCall(fields) : mergeCall(known.record, fields);
    const phase = PHASE_OF_STATUS[record.status];
    const reached = rankOf(phase) >= rankOf(floor) ? phase : floor;
    const step = advance(
      known ?? { phase: "pending", record },
      record,
      reached,
    );
    calls.set(record.id, step.next);
    const isNew = known === undefined;
    const isComposing = isNew && step.next.phase === "pending";
    return {
      next: step.next,
      events: isComposing ? [composing(record)] : step.events,
    };
  }

  function announcedOf(fields: ToolCallFields): AnnouncedCall {
    const tracked = calls.get(fields.toolCallId);
    if (tracked === undefined || tracked.phase === "pending") {
      return { callId: fields.toolCallId, ...describeCall(openCall(fields)) };
    }
    const described =
      tracked.phase === "announced"
        ? tracked.described
        : describeCall(tracked.record);
    return { callId: tracked.record.id, ...described };
  }

  return {
    handleUpdate(update) {
      switch (update.kind) {
        case "message":
          return update.text === ""
            ? []
            : [{ type: "assistant_text_delta", text: update.text }];
        case "thought":
          return [{ type: "activity", kind: "thinking" }];
        case "tool_call":
        case "tool_call_update":
          return track(update.call, "pending").events;
        case "compaction":
          if (update.status === "completed") isCompacted = true;
          return update.status === "in_progress"
            ? [{ type: "activity", kind: "compacting" }]
            : [];
        case "ignored":
          return [];
      }
    },
    nameCall(fields) {
      const step = track(fields, "announced");
      return { events: step.events, call: announcedOf(fields) };
    },
    finishTurn() {
      const stopped = [...calls.values()].flatMap((call) =>
        call.phase === "announced" ? [stoppedResult(call)] : [],
      );
      calls.clear();
      return stopped;
    },
    takeCompaction() {
      const wasCompacted = isCompacted;
      isCompacted = false;
      return wasCompacted;
    },
  };
}
