import { z } from "zod";
import {
  type CallEnd,
  type HeldCalls,
  holdRefusalOf,
  isHoldConsumedBy,
} from "../agent/held-calls.js";
import {
  isMutatingBuilderItem,
  isMutatingItem,
  isReadOnlyItem,
} from "../agent/item-kinds.js";
import type {
  RunnerToolResult,
  RunnerToolUse,
} from "../agent/runner-events.js";
import { storedToolItem } from "../audit/activity-target.js";
import type { AllowedBy, ToolOutcome } from "../constants/audit.js";
import {
  EVENT_TYPES,
  STATUS,
  type ToolCallEndEventType,
} from "../protocol/events.js";
import type { ToolItem } from "../protocol/tool-items.js";
import { toolItemOf } from "../providers/tool-items.js";
import type { CallAudit, CallDecision } from "../audit/call-audit.js";
import type { ConversationStore } from "../state/conversations.js";
import type { TurnRegistry } from "./turn-registry.js";

/** What starting, ending and stopping a tool call reads and writes. */
export interface ToolCallServices {
  turns: Pick<TurnRegistry, "get">;
  conversationStore: Pick<
    ConversationStore,
    "get" | "appendMessage" | "patchMessages"
  >;
  callAudit: Pick<CallAudit, "lookup">;
  heldCalls: Pick<HeldCalls, "observe" | "endTurn">;
}

/**
 * What a call that ran without any recorded decision was allowed by. Claude
 * runs the commands it deems read-only and, in Accept edits, the edits, without
 * asking; Codex runs sandboxed commands the same way.
 */
interface AllowedByMatcher {
  allowedBy: AllowedBy;
  matches: (item: ToolItem) => boolean;
}

/**
 * Tried in order. The `rule` entry covers edits accepted by the conversation's
 * Accept edits mode, a standing rule.
 */
const DEFAULT_ALLOWED_BY: readonly AllowedByMatcher[] = [
  { allowedBy: "builder_auto", matches: isMutatingBuilderItem },
  { allowedBy: "read_auto", matches: isReadOnlyItem },
  { allowedBy: "rule", matches: (item) => item.type === "file_change" },
  { allowedBy: "read_auto", matches: (item) => item.type === "command" },
];

const FALLBACK_ALLOWED_BY: AllowedBy = "read_auto";

const OUTCOME_BY_DECISION: Partial<
  Record<AllowedBy, Extract<ToolOutcome, "blocked" | "denied">>
> = {
  blocked: "blocked",
  denied: "denied",
  auto_denied: "denied",
  expired: "denied",
};

const STOPPED_RESULT = "stopped";

/** An image block as Claude hands it over, then as MCP defines it, which Codex passes on. */
const ImageBlockSchema = z.union([
  z
    .object({
      type: z.literal("image"),
      source: z.object({
        type: z.literal("base64"),
        media_type: z.string(),
        data: z.string(),
      }),
    })
    .transform(({ source }) => ({
      mimeType: source.media_type,
      data: source.data,
    })),
  z.object({
    type: z.literal("image"),
    mimeType: z.string(),
    data: z.string(),
  }),
]);

const StoredBlocksSchema = z.array(
  z.union([
    ImageBlockSchema.transform(({ mimeType, data }) => ({
      type: "image",
      mimeType,
      bytes: Buffer.byteLength(data, "base64"),
    })),
    z.unknown(),
  ]),
);

const BlocksHolderSchema = z.object({ content: StoredBlocksSchema });

function defaultAllowedBy(item: ToolItem): AllowedBy {
  return (
    DEFAULT_ALLOWED_BY.find((m) => m.matches(item))?.allowedBy ??
    FALLBACK_ALLOWED_BY
  );
}

function decisionOf(
  services: ToolCallServices,
  conversationId: string,
  callId: string,
): CallDecision | undefined {
  return services.callAudit.lookup(conversationId, callId);
}

function endOf(
  ev: RunnerToolResult,
  decision: CallDecision | undefined,
  item: ToolItem,
): CallEnd {
  if (ev.isStopped === true) return { outcome: "stopped" };
  const decided =
    decision === undefined
      ? undefined
      : OUTCOME_BY_DECISION[decision.allowedBy];
  if (decided !== undefined) return { outcome: decided };
  if (item.type !== "mcp_tool") {
    return ev.isError
      ? { outcome: "failed", isHoldConsumed: false }
      : { outcome: "done" };
  }
  const held = holdRefusalOf(item, ev);
  if (held !== undefined) return { outcome: "held", ...held };
  if (!ev.isError) return { outcome: "done" };
  return { outcome: "failed", isHoldConsumed: isHoldConsumedBy(item, ev) };
}

/** Persists a call as it starts and tracks it on the running turn. */
export function startToolCall(
  services: ToolCallServices,
  conversationId: string,
  ev: RunnerToolUse,
): void {
  const turn = services.turns.get(conversationId);
  turn?.openCalls.set(ev.callId, {
    toolName: ev.toolName,
    args: ev.args,
    item: ev.item,
    startedAtMs: Date.now(),
  });
  if (turn !== undefined && isMutatingItem(ev.item)) {
    turn.mutatingCallIds.push(ev.callId);
  }
  services.conversationStore.appendMessage(conversationId, {
    role: "tool_use",
    content: JSON.stringify(ev.args),
    toolName: ev.toolName,
    callId: ev.callId,
    allowedBy: decisionOf(services, conversationId, ev.callId)?.allowedBy,
    isAutoFix: turn?.isAutoFix === true ? true : undefined,
    timestampMs: Date.now(),
  });
}

/** What the call does: from the running turn, else from the transcript's record of it. */
function itemOf(
  services: ToolCallServices,
  conversationId: string,
  callId: string,
): ToolItem {
  const open = services.turns.get(conversationId)?.openCalls.get(callId);
  if (open !== undefined) return open.item;
  const messages = services.conversationStore.get(conversationId)?.messages;
  const stored = [...(messages ?? [])]
    .reverse()
    .find((m) => m.role === "tool_use" && m.callId === callId);
  if (stored === undefined) return toolItemOf("", {});
  return storedToolItem(stored.toolName ?? "", stored.content);
}

function trackEnd(
  services: ToolCallServices,
  conversationId: string,
  ev: RunnerToolResult,
  item: ToolItem,
  end: CallEnd,
): void {
  const turn = services.turns.get(conversationId);
  if (turn === undefined) return;
  const open = turn.openCalls.get(ev.callId);
  turn.openCalls.delete(ev.callId);
  if (open?.item.type === "mcp_tool") {
    services.heldCalls.observe(conversationId, ev.callId, open.item, end);
  }
  const { outcome } = end;
  if (outcome === "held") {
    turn.mutatingCallIds = turn.mutatingCallIds.filter(
      (callId) => callId !== ev.callId,
    );
  }
  if (outcome === "done" && isMutatingBuilderItem(item)) turn.builderOps++;
}

/**
 * A call's result with each image reduced to its type and decoded size: the
 * chat never draws the image, and its base64 would bloat the transcript store
 * and every event that carries the result.
 */
function withoutImageBytes({ result }: Pick<RunnerToolResult, "result">) {
  const blocks = StoredBlocksSchema.safeParse(result);
  if (blocks.success) return blocks.data;
  const holder = BlocksHolderSchema.safeParse(result);
  return holder.success ? Object.assign({}, result, holder.data) : result;
}

/**
 * Ends a call: works out its outcome and how it was allowed, persists both on
 * the stored result (and the way it was allowed on the stored call), and
 * answers the event the chat is sent.
 */
export function endToolCall(
  services: ToolCallServices,
  conversationId: string,
  ev: RunnerToolResult,
): ToolCallEndEventType {
  const item = itemOf(services, conversationId, ev.callId);
  const decision = decisionOf(services, conversationId, ev.callId);
  const end = endOf(ev, decision, item);
  const { outcome } = end;
  const allowedBy = decision?.allowedBy ?? defaultAllowedBy(item);
  trackEnd(services, conversationId, ev, item, end);
  const status = ev.isError ? STATUS.ERROR : STATUS.SUCCESS;
  const result = withoutImageBytes(ev);
  services.conversationStore.patchMessages(
    conversationId,
    (m) => m.role === "tool_use" && m.callId === ev.callId,
    { allowedBy },
  );
  services.conversationStore.appendMessage(conversationId, {
    role: "tool_result",
    content: JSON.stringify(result ?? null),
    callId: ev.callId,
    status,
    outcome,
    allowedBy,
    timestampMs: Date.now(),
  });
  return {
    type: EVENT_TYPES.TOOL_CALL_END,
    conversationId,
    callId: ev.callId,
    status,
    result,
    outcome,
    allowedBy,
  };
}

/** The calls a cut-short turn left open, ended as `stopped`. */
export function stopOpenCalls(
  services: ToolCallServices,
  conversationId: string,
): ToolCallEndEventType[] {
  const turn = services.turns.get(conversationId);
  const events = [...(turn?.openCalls.keys() ?? [])].map((callId) =>
    endToolCall(services, conversationId, {
      type: "tool_result",
      callId,
      result: STOPPED_RESULT,
      isError: true,
      isStopped: true,
    }),
  );
  services.heldCalls.endTurn(conversationId);
  return events;
}
