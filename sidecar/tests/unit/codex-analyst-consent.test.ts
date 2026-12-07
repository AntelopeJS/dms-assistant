import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { ToolDecision } from "../../src/agent/provider.js";
import { setBuilderAvailable } from "../../src/builder/capability.js";
import { createCodexAdapter } from "../../src/providers/codex/adapter.js";
import { createCodexPermissionHandler } from "../../src/providers/codex/permissions.js";
import type { ChatMode, TurnSettings } from "../../src/state/settings-types.js";
import { createTestBus } from "../helpers/permission-bus.js";
import { TURN_SETTINGS } from "../helpers/turn-settings.js";

beforeAll(() => setBuilderAvailable(true));
afterAll(() => setBuilderAvailable(false));

const ELICITATION_METHOD = "mcpServer/elicitation/request";
const DMS_ASSISTANT_SERVER = "dms-assistant";
const DMS_SERVER = "dms";
const ACCEPTED = { action: "accept", content: {}, _meta: null };
const DECLINED = { action: "decline", content: null, _meta: null };

interface StartedCall {
  id: string;
  server: string;
  tool: string;
  arguments: Record<string, string>;
}

const DATA_CALL = {
  id: "call_rows",
  server: DMS_ASSISTANT_SERVER,
  tool: "data_read_rows",
  arguments: { tableId: "orders" },
};
const PAGE_CALL = {
  id: "call_page",
  server: DMS_ASSISTANT_SERVER,
  tool: "get_current_page",
  arguments: {},
};
const CREATE_CALL = {
  id: "call_create",
  server: DMS_SERVER,
  tool: "builder_create_page",
  arguments: { route: "/new" },
};

/** A permission handler for an Analyst session with these MCP calls in flight. */
function setupAnalyst(
  settings: TurnSettings,
  calls: StartedCall[],
  isMemberConfirmed: (toolName: string) => boolean = () => false,
) {
  const adapter = createCodexAdapter();
  for (const call of calls) {
    adapter.handle({
      method: "item/started",
      params: {
        item: { type: "mcpToolCall", status: "inProgress", ...call },
      },
    });
  }
  const { bus } = createTestBus();
  const requestPermission = vi.spyOn(bus, "requestPermission");
  const decisions: ToolDecision[] = [];
  const handler = createCodexPermissionHandler({
    conversationId: "conv-analyst",
    permissionBus: bus,
    getSettings: () => settings,
    getChanges: () => [],
    hostProjectRoot: "/srv/app",
    moduleRoots: [],
    getPendingMcpCalls: () => adapter.pendingMcpCalls(),
    onToolDecision: (decision) => decisions.push(decision),
    isMemberConfirmed,
    profile: "analyst",
  });
  return { handler, decisions, requestPermission };
}

function toolConsent(call: StartedCall) {
  return {
    id: 7,
    method: ELICITATION_METHOD,
    params: {
      threadId: "thread",
      turnId: "turn",
      serverName: call.server,
      mode: "form",
      _meta: {
        codex_approval_kind: "mcp_tool_call",
        persist: ["session", "always"],
        tool_params: call.arguments,
      },
      message: `Allow the ${call.server} MCP server to run tool "${call.tool}"?`,
      requestedSchema: { type: "object", properties: {} },
    },
  };
}

const MODES: ChatMode[] = ["normal", "acceptEdits", "plan"];
const CELLS = MODES.flatMap((mode) =>
  (["vibe", "safe"] as const).map((generationMode) => ({
    mode,
    generationMode,
  })),
);

describe("an Analyst session's call consent on Codex", () => {
  it.each(CELLS)(
    "accepts its own data tool in $mode, $generationMode (fails an Analyst allowlist that leaves out the data tools)",
    async (cell) => {
      const { handler, decisions } = setupAnalyst(
        { ...TURN_SETTINGS, ...cell },
        [DATA_CALL],
      );
      expect(await handler.handle(toolConsent(DATA_CALL))).toEqual(ACCEPTED);
      expect(decisions).toEqual([
        {
          callId: "call_rows",
          toolName: "mcp__dms-assistant__data_read_rows",
          allowedBy: "read_auto",
        },
      ]);
    },
  );

  it("accepts a tool the member confirms without recording read_auto: a session that did would audit execute_action as a read", async () => {
    const execute = {
      id: "call_execute",
      server: DMS_ASSISTANT_SERVER,
      tool: "execute_action",
      arguments: { proposalId: "p-1" },
    };
    const { handler, decisions } = setupAnalyst(
      TURN_SETTINGS,
      [execute],
      (toolName) => toolName === "mcp__dms-assistant__execute_action",
    );
    expect(await handler.handle(toolConsent(execute))).toEqual(ACCEPTED);
    expect(decisions).toEqual([]);
  });

  it("declines a chat tool and a DMS MCP tool that a Builder session runs (fails an Analyst session that accepts every auto-allowed tool)", async () => {
    const { handler, decisions } = setupAnalyst(TURN_SETTINGS, [
      PAGE_CALL,
      CREATE_CALL,
    ]);
    expect(await handler.handle(toolConsent(PAGE_CALL))).toEqual(DECLINED);
    expect(await handler.handle(toolConsent(CREATE_CALL))).toEqual(DECLINED);
    expect(decisions.map((decision) => decision.allowedBy)).toEqual([
      "blocked",
      "blocked",
    ]);
  });

  it("declines a command approval without asking, even in Ask first (fails an Analyst session that prompts like Builder)", async () => {
    const { handler, requestPermission } = setupAnalyst(
      { ...TURN_SETTINGS, mode: "normal", generationMode: "vibe" },
      [],
    );
    expect(
      await handler.handle({
        id: 9,
        method: "item/commandExecution/requestApproval",
        params: { command: "cat .env", itemId: "item-1" },
      }),
    ).toEqual({ decision: "decline" });
    expect(requestPermission).not.toHaveBeenCalled();
  });
});
