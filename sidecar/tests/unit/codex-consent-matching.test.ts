import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createHeldCalls } from "../../src/agent/held-calls.js";
import type { ToolDecision } from "../../src/agent/provider.js";
import { setBuilderAvailable } from "../../src/builder/capability.js";
import { createCodexAdapter } from "../../src/providers/codex/adapter.js";
import { createCodexPermissionHandler } from "../../src/providers/codex/permissions.js";
import type { JsonValue } from "../../src/protocol/json.js";
import { createTestBus } from "../helpers/permission-bus.js";
import { TURN_SETTINGS } from "../helpers/turn-settings.js";

beforeAll(() => setBuilderAvailable(true));
afterAll(() => setBuilderAvailable(false));

const CONVERSATION_ID = "conv-consent";
const DMS_SERVER = "dms";
const ACCEPTED = { action: "accept", content: {}, _meta: null };
const DECLINED = { action: "decline", content: null, _meta: null };
const ARGS = { pageRef: "/about" };

interface StartedCall {
  id: string;
  tool: string;
}

const READ: StartedCall = { id: "call_read", tool: "builder_page_structure" };
const REMOVE: StartedCall = { id: "call_remove", tool: "builder_remove_block" };
const DELETE: StartedCall = { id: "call_delete", tool: "builder_delete_page" };

/** A handler whose person refuses every card, with these DMS calls in flight, all on the same arguments. */
function setup(calls: readonly StartedCall[]) {
  const adapter = createCodexAdapter();
  for (const { id, tool } of calls) {
    const call = { id, tool, server: DMS_SERVER, arguments: ARGS };
    adapter.handle({
      method: "item/started",
      params: {
        item: { type: "mcpToolCall", status: "inProgress", ...call },
      },
    });
  }
  const { bus } = createTestBus();
  const requestPermission = vi
    .spyOn(bus, "requestPermission")
    .mockResolvedValue({ isAllowed: false, allowedBy: "denied" });
  const held = createHeldCalls();
  const decisions: ToolDecision[] = [];
  const handler = createCodexPermissionHandler({
    conversationId: CONVERSATION_ID,
    permissionBus: bus,
    getSettings: () => TURN_SETTINGS,
    getChanges: () => [],
    hostProjectRoot: "/srv/app",
    moduleRoots: [],
    getPendingMcpCalls: () => adapter.pendingMcpCalls(),
    onToolDecision: (decision) => decisions.push(decision),
    isHeldCall: (callId, call) =>
      !held.letsThrough(CONVERSATION_ID, callId, call),
  });
  const answer = (message: string, meta: Record<string, JsonValue>) =>
    handler.handle({
      id: 7,
      method: "mcpServer/elicitation/request",
      params: {
        threadId: "thread",
        turnId: "turn",
        serverName: DMS_SERVER,
        mode: "form",
        message,
        _meta: { codex_approval_kind: "mcp_tool_call", ...meta },
        requestedSchema: { type: "object", properties: {} },
      },
    });
  return { answer, decisions, requestPermission };
}

const WITH_ARGS = { tool_params: ARGS };
const NAMELESS = "Allow this call?";
const questionOf = ({ tool }: StartedCall) =>
  `Allow the dms MCP server to run tool "${tool}"?`;

describe("a Codex consent with several calls in flight", () => {
  it("is judged as the tool its question names, not as another call with the same arguments (fails a match by server and arguments)", async () => {
    const { answer, requestPermission } = setup([READ, REMOVE]);
    expect(await answer(questionOf(REMOVE), WITH_ARGS)).toEqual(DECLINED);
    expect(requestPermission).toHaveBeenCalledWith(
      expect.objectContaining({ callId: REMOVE.id }),
    );
    expect(await answer(questionOf(READ), WITH_ARGS)).toEqual(ACCEPTED);
  });

  it.each([
    ["the same arguments", WITH_ARGS],
    ["no arguments in the consent", {}],
  ])(
    "is declined when two different calls fit it: %s (fails a match that takes the first or the last)",
    async (_label, meta) => {
      const { answer, decisions } = setup([REMOVE, READ]);
      expect(await answer(NAMELESS, meta)).toEqual(DECLINED);
      expect(decisions).toEqual([]);
    },
  );

  it("is accepted without arguments when one call is in flight (fails a match that needs the arguments)", async () => {
    const { answer } = setup([READ]);
    expect(await answer(NAMELESS, {})).toEqual(ACCEPTED);
  });

  it("takes one of two identical calls each, and asks about the second when the DMS may hold the first (fails a consent matched twice to the same call)", async () => {
    const { answer, requestPermission } = setup([
      DELETE,
      { ...DELETE, id: "call_again" },
    ]);
    expect(await answer(questionOf(DELETE), WITH_ARGS)).toEqual(ACCEPTED);
    expect(requestPermission).not.toHaveBeenCalled();
    expect(await answer(questionOf(DELETE), WITH_ARGS)).toEqual(DECLINED);
    expect(requestPermission).toHaveBeenCalledTimes(1);
    expect(requestPermission).toHaveBeenCalledWith(
      expect.objectContaining({ callId: "call_again" }),
    );
    expect(await answer(questionOf(DELETE), WITH_ARGS)).toEqual(DECLINED);
    expect(requestPermission).toHaveBeenCalledTimes(1);
  });
});
