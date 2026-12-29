import { describe, expect, it } from "vitest";
import { createHeldCalls, type HeldCalls } from "../../src/agent/held-calls.js";
import type { RunnerToolResult } from "../../src/agent/runner-events.js";
import { type McpToolItem, mcpToolName } from "../../src/agent/tool-items.js";
import {
  coreConfirmationGate,
  DMS_GATED_TOOLS,
  SESSION,
} from "../helpers/core-confirmation-gate.js";
import { mcpCall, toolUse } from "../helpers/tool-items.js";
import { playTurn, TURN_CONVERSATION_ID } from "../helpers/turn-events.js";

const DELETE = "mcp__dms__builder_delete_resource";
const ARGS = { ref: "orders", keepData: false };
const HELD = mcpCall(DELETE, ARGS);

type Gate = ReturnType<
  typeof coreConfirmationGate.createRepeatConfirmationGate
>;
type Refusal = NonNullable<ReturnType<Gate["hold"]>>;

const AS_REPORTED_BY = {
  claude: (refusal: Refusal) => refusal.content,
  codex: (refusal: Refusal) => ({
    content: refusal.content,
    structuredContent: null,
    _meta: null,
  }),
};

function endCall(
  heldCalls: HeldCalls,
  call: McpToolItem,
  answer: Pick<RunnerToolResult, "result">,
): void {
  playTurn(
    [
      toolUse("call", mcpToolName(call.server, call.tool), call.args),
      { type: "tool_result", callId: "call", ...answer, isError: true },
    ],
    heldCalls,
  );
}

function refusalOf(gate: Gate, args: Parameters<Gate["hold"]>[2]): Refusal {
  const refusal = gate.hold(SESSION, "builder_delete_resource", args);
  if (refusal === undefined) throw new Error("the DMS ran a first call");
  return refusal;
}

function heldAfterRefusal(now: () => number = () => 0) {
  const gate = coreConfirmationGate.createRepeatConfirmationGate(now);
  const held = createHeldCalls(now);
  endCall(held, HELD, { result: refusalOf(gate, ARGS).content });
  return { gate, held };
}

function isHeld(
  held: HeldCalls,
  conversationId: string,
  call: McpToolItem,
): boolean {
  return held.holdOf(conversationId, call) !== undefined;
}

describe("held calls, from the DMS's answer", () => {
  it.each(Object.entries(AS_REPORTED_BY))(
    "holds the call the DMS's own gate refused, as %s reports it (fails a detector the DMS's wording or a provider's shape escapes)",
    (_provider, report) => {
      const gate = coreConfirmationGate.createRepeatConfirmationGate(() => 0);
      const held = createHeldCalls(() => 0);
      endCall(held, HELD, { result: report(refusalOf(gate, ARGS)) });
      expect(
        isHeld(
          held,
          TURN_CONVERSATION_ID,
          mcpCall(DELETE, { keepData: false, ref: "orders" }),
        ),
      ).toBe(true);
    },
  );

  it.each(Object.entries(AS_REPORTED_BY))(
    "holds an answer that ends with the DMS's hold code, whatever its prose, as %s reports it (fails a detector that reads only the prose)",
    (_provider, report) => {
      const held = createHeldCalls(() => 0);
      const content = [
        { type: "text" as const, text: "Reworded: this deletion waits." },
        {
          type: "text" as const,
          text: '{"code":"confirmation_required"}',
        },
      ];
      endCall(held, HELD, { result: report({ content, isError: true }) });
      expect(isHeld(held, TURN_CONVERSATION_ID, HELD)).toBe(true);
    },
  );

  it("holds a refusal that carries no code, by its prose, as a DMS released before the code answers (fails a detector with no prose fallback)", () => {
    const held = createHeldCalls(() => 0);
    const prose =
      "builder_delete_resource was not run: no one has confirmed it yet.";
    endCall(held, HELD, { result: [{ type: "text", text: prose }] });
    expect(isHeld(held, TURN_CONVERSATION_ID, HELD)).toBe(true);
  });

  it("does not hold the DMS's refusal prose when the answer ends with another code (fails a prose fallback that fires beside a code)", () => {
    const held = createHeldCalls(() => 0);
    const prose =
      "builder_delete_resource was not run: no one has confirmed it yet.";
    endCall(held, HELD, {
      result: [
        { type: "text", text: prose },
        { type: "text", text: '{"code":"invalid_config"}' },
      ],
    });
    expect(isHeld(held, TURN_CONVERSATION_ID, HELD)).toBe(false);
  });

  it.each(['{"ok":true}', '{"code":"not_found"}', "not json"])(
    "does not hold an answer that ends with %s (fails a detector that holds any JSON ending)",
    (last) => {
      const held = createHeldCalls(() => 0);
      const content = [
        { type: "text", text: "builder_delete_resource failed." },
        { type: "text", text: last },
      ];
      endCall(held, HELD, { result: content });
      expect(isHeld(held, TURN_CONVERSATION_ID, HELD)).toBe(false);
    },
  );
});

describe("held calls, once held", () => {
  it("holds every call to the held tool, whatever its arguments, as the DMS drops the keys its tool does not know (fails a hold keyed on the raw arguments)", () => {
    const { held } = heldAfterRefusal();
    expect(
      isHeld(held, TURN_CONVERSATION_ID, {
        ...HELD,
        args: { ...ARGS, force: true },
      }),
    ).toBe(true);
    expect(
      isHeld(held, TURN_CONVERSATION_ID, {
        ...HELD,
        args: { ref: "customers" },
      }),
    ).toBe(true);
  });

  it("keeps the tool held while another of its calls is held, after one ran (fails a release of the whole tool)", () => {
    const { gate, held } = heldAfterRefusal();
    const otherArgs = { ref: "customers" };
    const other = mcpCall(DELETE, otherArgs);
    endCall(held, other, { result: refusalOf(gate, otherArgs).content });
    held.observe(TURN_CONVERSATION_ID, "call", HELD, { outcome: "done" });
    expect(
      gate.hold(SESSION, "builder_delete_resource", otherArgs),
    ).toBeUndefined();
    expect(isHeld(held, TURN_CONVERSATION_ID, other)).toBe(true);
  });

  it("keeps the held call after a run with a key the DMS's tool knows, which the DMS ran on another hold (fails a release by argument subset, which skips the card of the call the DMS still holds)", () => {
    const gate = coreConfirmationGate.createRepeatConfirmationGate(() => 0);
    const held = createHeldCalls(() => 0);
    const heldArgs = { ref: "orders" };
    const runArgs = { ref: "orders", keepData: true };
    const heldCall = mcpCall(DELETE, heldArgs);
    const run = mcpCall(DELETE, runArgs);
    endCall(held, heldCall, { result: refusalOf(gate, heldArgs).content });
    endCall(held, run, { result: refusalOf(gate, runArgs).content });
    expect(
      gate.hold(SESSION, "builder_delete_resource", runArgs),
    ).toBeUndefined();
    held.observe(TURN_CONVERSATION_ID, "call", run, { outcome: "done" });
    expect(held.holdOf(TURN_CONVERSATION_ID, heldCall)).toEqual({
      match: "same_call",
      preview: heldArgs,
    });
    expect(
      gate.hold(SESSION, "builder_delete_resource", heldArgs),
    ).toBeUndefined();
  });

  it("tells the repeat, with the DMS's preview, from another call of the tool, with none (fails a card that shows another call as the held one)", () => {
    const { held } = heldAfterRefusal();
    expect(held.holdOf(TURN_CONVERSATION_ID, HELD)).toEqual({
      match: "same_call",
      preview: ARGS,
    });
    expect(
      held.holdOf(TURN_CONVERSATION_ID, {
        ...HELD,
        args: { ref: "customers" },
      }),
    ).toEqual({ match: "same_tool" });
  });

  it("keeps a hold to its own conversation: another one neither sees it nor releases it (fails a hold the chat keeps for the whole sidecar)", () => {
    const { held } = heldAfterRefusal();
    const other = "conv-other";
    expect(isHeld(held, other, HELD)).toBe(false);
    expect(held.holdOf(other, HELD)).toBeUndefined();
    held.observe(other, "call", HELD, { outcome: "done" });
    expect(isHeld(held, TURN_CONVERSATION_ID, HELD)).toBe(true);
  });

  it("counts another tool or server as another call (fails a hold that asks before every DMS tool)", () => {
    const { held } = heldAfterRefusal();
    expect(
      isHeld(
        held,
        TURN_CONVERSATION_ID,
        mcpCall("mcp__dms__builder_delete_page", ARGS),
      ),
    ).toBe(false);
    expect(
      isHeld(
        held,
        TURN_CONVERSATION_ID,
        mcpCall("mcp__dms-assistant__builder_delete_resource", ARGS),
      ),
    ).toBe(false);
  });

  it("releases the call once it ran and succeeded, as the DMS consumed its hold (fails a hold kept after a run that succeeded)", () => {
    const { held } = heldAfterRefusal();
    held.observe(TURN_CONVERSATION_ID, "call", HELD, { outcome: "done" });
    expect(isHeld(held, TURN_CONVERSATION_ID, HELD)).toBe(false);
  });

  it.each([
    { outcome: "failed", isHoldConsumed: false },
    { outcome: "denied" },
    { outcome: "blocked" },
    { outcome: "stopped" },
  ] as const)(
    "keeps the call held after it ended $outcome with no word that the DMS used its hold, which may have stopped before the DMS's gate (fails a release that lets the next identical call run unasked)",
    (end) => {
      const { held } = heldAfterRefusal();
      held.observe(TURN_CONVERSATION_ID, "call", HELD, end);
      expect(isHeld(held, TURN_CONVERSATION_ID, HELD)).toBe(true);
    },
  );

  it("keeps the call held for as long as the DMS runs its repeat (fails a window shorter than the DMS's)", () => {
    let nowMs = 0;
    const { gate, held } = heldAfterRefusal(() => nowMs);
    nowMs = coreConfirmationGate.REPEAT_CONFIRMATION_WINDOW_MS;
    expect(isHeld(held, TURN_CONVERSATION_ID, HELD)).toBe(true);
    expect(gate.hold(SESSION, "builder_delete_resource", ARGS)).toBeUndefined();
  });
});

describe("a call sent before an identical one ended", () => {
  const letsThrough = (held: HeldCalls, id: string, call = HELD) =>
    held.letsThrough(TURN_CONVERSATION_ID, id, call);

  it("lets the first through and not the second, which the DMS would run as its confirmation (fails a hold known only from its refusal)", () => {
    const gate = coreConfirmationGate.createRepeatConfirmationGate(() => 0);
    const held = createHeldCalls(() => 0);
    expect(letsThrough(held, "first")).toBe(true);
    expect(refusalOf(gate, ARGS).content).toHaveLength(2);
    expect(letsThrough(held, "second")).toBe(false);
    expect(
      letsThrough(held, "third", mcpCall(DELETE, { ...ARGS, force: true })),
    ).toBe(false);
    expect(gate.hold(SESSION, "builder_delete_resource", ARGS)).toBeUndefined();
  });

  it("answers the same for a call it is asked about twice, and frees the tool once the call ended (fails a call that waits for itself or a mark that never clears)", () => {
    const held = createHeldCalls(() => 0);
    expect(letsThrough(held, "first")).toBe(true);
    expect(letsThrough(held, "first")).toBe(true);
    held.observe(TURN_CONVERSATION_ID, "first", HELD, { outcome: "done" });
    expect(letsThrough(held, "second")).toBe(true);
  });

  it.each(["builder_list_pages", "builder_add_field", "builder_add_block"])(
    "lets several calls of %s through together, as the DMS never holds one (fails a check that asks about any two calls)",
    (tool) => {
      const held = createHeldCalls(() => 0);
      const call = mcpCall(`mcp__dms__${tool}`, {});
      expect(letsThrough(held, "first", call)).toBe(true);
      expect(letsThrough(held, "second", call)).toBe(true);
    },
  );

  it("counts each tool the pinned DMS gates (fails a list that misses one the DMS added)", () => {
    const missed = DMS_GATED_TOOLS.filter((tool) => {
      const held = createHeldCalls(() => 0);
      const call = mcpCall(`mcp__dms__${tool}`, {});
      letsThrough(held, "first", call);
      return letsThrough(held, "second", call);
    });
    expect(DMS_GATED_TOOLS).toContain("builder_delete_resource");
    expect(missed).toEqual([]);
  });
});

describe("a call cut off by the end of its turn", () => {
  it("counts as held for the DMS's window, as its refusal may have been on its way (fails a stop that forgets the call)", () => {
    let nowMs = 0;
    const held = createHeldCalls(() => nowMs);
    playTurn([toolUse("cut", DELETE, ARGS), { type: "done" }], held);
    expect(held.letsThrough(TURN_CONVERSATION_ID, "next", HELD)).toBe(false);
    nowMs = coreConfirmationGate.REPEAT_CONFIRMATION_WINDOW_MS + 1;
    expect(held.letsThrough(TURN_CONVERSATION_ID, "later", HELD)).toBe(true);
  });

  it("counts as held when it was let through and never reported (fails an end of turn that reads only the reported calls)", () => {
    const held = createHeldCalls(() => 0);
    held.letsThrough(TURN_CONVERSATION_ID, "unreported", HELD);
    playTurn([{ type: "done" }], held);
    expect(isHeld(held, TURN_CONVERSATION_ID, HELD)).toBe(true);
  });

  it("is not held when the DMS never holds its tool (fails a stop that asks before every tool)", () => {
    const held = createHeldCalls(() => 0);
    const add = "mcp__dms__builder_add_field";
    playTurn([toolUse("cut", add, {}), { type: "done" }], held);
    expect(isHeld(held, TURN_CONVERSATION_ID, mcpCall(add, {}))).toBe(false);
  });
});

describe("held calls, after a failed run", () => {
  it("releases the call once its run failed with the DMS's word that it used its hold (fails a hold kept after a failure past the gate, which asks twice on the retry)", () => {
    const { held } = heldAfterRefusal();
    const builderError = '{"ok":false,"error":{"code":"conflict"}}';
    endCall(held, HELD, {
      result: [
        { type: "text", text: builderError },
        { type: "text", text: '{"code":"confirmation_consumed"}' },
      ],
    });
    expect(isHeld(held, TURN_CONVERSATION_ID, HELD)).toBe(false);
  });

  it("keeps the call held when its run failed with another code, as a failure before the DMS's gate carries none (fails a release on any failure)", () => {
    const { held } = heldAfterRefusal();
    endCall(held, HELD, {
      result: [
        { type: "text", text: "Preview failed: the catalog is unreachable." },
        { type: "text", text: '{"code":"unavailable"}' },
      ],
    });
    expect(isHeld(held, TURN_CONVERSATION_ID, HELD)).toBe(true);
  });
});
