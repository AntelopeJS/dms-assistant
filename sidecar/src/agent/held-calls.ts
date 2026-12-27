import { z } from "zod";
import {
  DMS_MCP_HOLD_CODE,
  DMS_MCP_HOLD_CONSUMED_CODE,
  DMS_MCP_HOLD_PREVIEW_PREFIX,
  DMS_MCP_HOLD_REFUSAL_SUFFIX,
  DMS_MCP_HOLD_WINDOW_MS,
  DMS_MCP_SERVER_KEY,
} from "../constants/mcp.js";
import type { ToolOutcome } from "../constants/audit.js";
import { type JsonValue, JsonValueSchema } from "../protocol/json.js";
import { mayBeHeld } from "./item-kinds.js";
import type { RunnerToolResult } from "./runner-events.js";
import type { McpToolItem } from "./tool-items.js";

/**
 * A call the DMS holds: what it showed of the call in its refusal, its
 * arguments with what the builder worked out, such as a configuration diff or
 * the pages a mapping removes. Absent when the refusal shows none.
 */
export interface HeldCall {
  preview: JsonValue | undefined;
}

/**
 * How a call stands to the held calls of its conversation: the same call as
 * one the DMS holds, with that hold's preview, or another call to a tool the
 * DMS holds a call of.
 */
export type HoldMatch =
  | ({ match: "same_call" } & HeldCall)
  | { match: "same_tool" };

/**
 * How a call ended, as the held calls read it: a held one with its preview, a
 * failed one with whether the DMS says it used its hold first.
 */
export type CallEnd =
  | ({ outcome: "held" } & HeldCall)
  | { outcome: "failed"; isHoldConsumed: boolean }
  | { outcome: Exclude<ToolOutcome, "held" | "failed"> };

interface Hold extends HeldCall {
  conversationId: string;
  tool: string;
  expiresAtMs: number;
}

/** A call let through whose end is not known yet. */
interface RunningCall {
  conversationId: string;
  call: McpToolItem;
}

/**
 * The DMS MCP's calls held until someone confirms them. The DMS refuses the
 * first such call and runs an identical one repeated within its window, so
 * the chat asks the person before it lets that repeat through. The DMS keeps
 * each hold for the MCP session that was refused, and each conversation runs
 * its own session, so the chat keeps each hold for its conversation: a call
 * in one conversation never records, consults or releases another's hold.
 */
export interface HeldCalls {
  /**
   * Whether the call may run without the person's word. No, when the
   * conversation holds a call to its tool, or when another call to a tool the
   * DMS may hold was let through and has not ended: the DMS may be about to
   * hold that one, and this one would confirm it.
   */
  letsThrough(
    conversationId: string,
    callId: string,
    call: McpToolItem,
  ): boolean;
  /**
   * How a call ended. It is held by its `held` outcome, and by a stop when the
   * DMS may hold its tool, as the refusal may have been cut off. It is released
   * once it succeeded.
   */
  observe(
    conversationId: string,
    callId: string,
    call: McpToolItem,
    end: CallEnd,
  ): void;
  /** Ends each call let through and still open as stopped: its turn is over. */
  endTurn(conversationId: string): void;
  /**
   * Whether the call's tool has a held call pending in the conversation,
   * whatever the call's arguments: the DMS drops the arguments its tool does
   * not know before it looks its hold up, so a repeat with another key can
   * still run.
   */
  isHeld(conversationId: string, call: McpToolItem): boolean;
  /**
   * How the call stands to the conversation's held calls, or `undefined` when
   * its tool has none held there.
   */
  holdOf(conversationId: string, call: McpToolItem): HoldMatch | undefined;
}

const TextBlockSchema = z.object({ type: z.literal("text"), text: z.string() });

const TextOfBlocksSchema = z
  .array(z.unknown())
  .transform((blocks) =>
    blocks
      .flatMap((block) => TextBlockSchema.safeParse(block).data?.text ?? [])
      .join("\n"),
  );

/**
 * A tool's answer as text: Claude hands the MCP content as a string or its
 * blocks, Codex the MCP result with its `content`, or an error's `message`.
 */
const AnswerTextSchema = z.union([
  z.string(),
  TextOfBlocksSchema,
  z.object({ content: TextOfBlocksSchema }).transform(({ content }) => content),
  z.object({ message: z.string() }).transform(({ message }) => message),
]);

const JsonObjectSchema = z.record(z.string(), JsonValueSchema);

function withSortedKeys(value: JsonValue): JsonValue {
  if (Array.isArray(value)) return value.map(withSortedKeys);
  const object = JsonObjectSchema.safeParse(value);
  if (!object.success) return value;
  return Object.fromEntries(
    Object.entries(object.data)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, inner]) => [key, withSortedKeys(inner)]),
  );
}

function callKey(conversationId: string, call: McpToolItem): string {
  return JSON.stringify([conversationId, call.tool, withSortedKeys(call.args)]);
}

function isDmsTool(call: McpToolItem): boolean {
  return call.server === DMS_MCP_SERVER_KEY;
}

function previewIn(text: string): JsonValue | undefined {
  const line = text
    .split("\n")
    .find((candidate) => candidate.startsWith(DMS_MCP_HOLD_PREVIEW_PREFIX));
  if (line === undefined) return undefined;
  try {
    return JsonValueSchema.parse(
      JSON.parse(line.slice(DMS_MCP_HOLD_PREVIEW_PREFIX.length)),
    );
  } catch {
    return undefined;
  }
}

const CodeSchema = z.object({ code: z.string() });

function endingCodeOf(text: string): string | undefined {
  const lastLine = text.slice(text.lastIndexOf("\n") + 1);
  try {
    return CodeSchema.safeParse(JSON.parse(lastLine)).data?.code;
  } catch {
    return undefined;
  }
}

/**
 * The DMS's refusal of a call it holds until someone confirms it, when the
 * tool's answer is one: read from the code it ends with, or from its prose
 * when it ends with no code at all.
 */
export function holdRefusalOf(
  call: McpToolItem,
  answer: Pick<RunnerToolResult, "result">,
): HeldCall | undefined {
  if (!isDmsTool(call)) return undefined;
  const text = AnswerTextSchema.safeParse(answer.result).data ?? "";
  const code = endingCodeOf(text);
  const isRefusal =
    code === undefined
      ? text.startsWith(`${call.tool}${DMS_MCP_HOLD_REFUSAL_SUFFIX}`)
      : code === DMS_MCP_HOLD_CODE;
  return isRefusal ? { preview: previewIn(text) } : undefined;
}

/**
 * Whether a failed call's answer ends with the DMS's code saying the call
 * passed its gate, so used its hold, before it failed.
 */
export function isHoldConsumedBy(
  call: McpToolItem,
  answer: Pick<RunnerToolResult, "result">,
): boolean {
  if (!isDmsTool(call)) return false;
  const text = AnswerTextSchema.safeParse(answer.result).data ?? "";
  return endingCodeOf(text) === DMS_MCP_HOLD_CONSUMED_CODE;
}

function releasesHold(end: CallEnd): boolean {
  if (end.outcome === "done") return true;
  return end.outcome === "failed" && end.isHoldConsumed;
}

/**
 * The held calls of every conversation. A refused call stays held for the
 * DMS's whole window, counted from when its refusal arrived, so never for
 * less time than the DMS holds it. Only a run with the same arguments that
 * succeeded, or that failed after the DMS says it used its hold, releases it.
 * When the chat cannot tell whether the DMS still holds a call, it asks once
 * more: that costs a question, never a missing one.
 *
 * - A run that fails with no word that the DMS used its hold keeps it: the DMS
 *   runs some of its work, such as a preview, before its gate, and keeps its
 *   hold when that fails.
 * - A repeat with a key the DMS's tool drops runs on the DMS's hold, but the
 *   chat's hold stays for the rest of the window, so the tool's later calls
 *   are asked on their first call too. Releasing the held calls whose
 *   arguments the run's contain would be unsafe: when the extra key is one
 *   the tool knows, the run consumed another hold, and the DMS would run the
 *   held call unasked.
 */
export function createHeldCalls(now: () => number = Date.now): HeldCalls {
  const holdByCall = new Map<string, Hold>();
  const running = new Map<string, RunningCall>();
  const dropExpired = (at: number): void => {
    for (const [key, hold] of holdByCall) {
      if (hold.expiresAtMs < at) holdByCall.delete(key);
    }
  };
  const holdOf = (
    conversationId: string,
    call: McpToolItem,
  ): HoldMatch | undefined => {
    if (!isDmsTool(call)) return undefined;
    dropExpired(now());
    const same = holdByCall.get(callKey(conversationId, call));
    if (same !== undefined) {
      return { match: "same_call", preview: same.preview };
    }
    const isToolHeld = [...holdByCall.values()].some(
      (h) => h.conversationId === conversationId && h.tool === call.tool,
    );
    return isToolHeld ? { match: "same_tool" } : undefined;
  };
  const observe: HeldCalls["observe"] = (conversationId, callId, call, end) => {
    running.delete(callId);
    if (!isDmsTool(call)) return;
    const at = now();
    dropExpired(at);
    const key = callKey(conversationId, call);
    const isHeld = end.outcome === "held";
    if (isHeld || (end.outcome === "stopped" && mayBeHeld(call))) {
      holdByCall.set(key, {
        conversationId,
        tool: call.tool,
        preview: isHeld ? end.preview : holdByCall.get(key)?.preview,
        expiresAtMs: at + DMS_MCP_HOLD_WINDOW_MS,
      });
    } else if (releasesHold(end)) {
      holdByCall.delete(key);
    }
  };
  return {
    letsThrough(conversationId, callId, call) {
      if (holdOf(conversationId, call) !== undefined) return false;
      if (!mayBeHeld(call)) return true;
      const isRepeat = [...running].some(
        ([id, other]) =>
          id !== callId &&
          other.conversationId === conversationId &&
          other.call.tool === call.tool,
      );
      if (!isRepeat) running.set(callId, { conversationId, call });
      return !isRepeat;
    },
    observe,
    endTurn(conversationId) {
      for (const [callId, open] of Array.from(running)) {
        if (open.conversationId !== conversationId) continue;
        observe(conversationId, callId, open.call, { outcome: "stopped" });
      }
    },
    isHeld: (conversationId, call) =>
      holdOf(conversationId, call) !== undefined,
    holdOf,
  };
}
