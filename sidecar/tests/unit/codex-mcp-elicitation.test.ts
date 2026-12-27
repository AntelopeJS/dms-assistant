import { isDeepStrictEqual } from "node:util";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { ToolDecision } from "../../src/agent/provider.js";
import type { McpToolItem } from "../../src/agent/tool-items.js";
import { setBuilderAvailable } from "../../src/builder/capability.js";
import { createCodexAdapter } from "../../src/providers/codex/adapter.js";
import { createCodexPermissionHandler } from "../../src/providers/codex/permissions.js";
import type { ChatMode, TurnSettings } from "../../src/state/settings-types.js";
import type { JsonValue } from "../../src/protocol/json.js";
import { createTestBus } from "../helpers/permission-bus.js";
import { TURN_SETTINGS } from "../helpers/turn-settings.js";

beforeAll(() => setBuilderAvailable(true));
afterAll(() => setBuilderAvailable(false));

const ELICITATION_METHOD = "mcpServer/elicitation/request";
const DMS_ASSISTANT_SERVER = "dms-assistant";
const DMS_SERVER = "dms";
const OTHER_SERVER = "other";
const ACCEPTED = { action: "accept", content: {}, _meta: null };
const DECLINED = { action: "decline", content: null, _meta: null };

interface StartedCall {
  id: string;
  server: string;
  tool: string;
  arguments: Record<string, string>;
}

function setup(
  settings: TurnSettings,
  calls: StartedCall[],
  beforeMutation?: () => Promise<void>,
  isHeldCall?: (callId: string, call: McpToolItem) => boolean,
  beforeLiveRead?: () => Promise<void>,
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
    conversationId: "conv-elicit",
    permissionBus: bus,
    getSettings: () => settings,
    getChanges: () => [],
    hostProjectRoot: "/srv/app",
    moduleRoots: [],
    getPendingMcpCalls: () => adapter.pendingMcpCalls(),
    onToolDecision: (decision) => decisions.push(decision),
    beforeMutation,
    beforeLiveRead,
    isHeldCall,
  });
  return { handler, decisions, requestPermission };
}

/** The consent Codex sends before an MCP tool call, as captured from the app-server. */
function toolConsent(
  serverName: string,
  tool: string,
  toolParams: Record<string, string>,
) {
  return {
    id: 7,
    method: ELICITATION_METHOD,
    params: {
      threadId: "thread",
      turnId: "turn",
      serverName,
      mode: "form",
      _meta: {
        codex_approval_kind: "mcp_tool_call",
        persist: ["session", "always"],
        tool_params: toolParams,
      },
      message: `Allow the ${serverName} MCP server to run tool "${tool}"?`,
      requestedSchema: { type: "object", properties: {} },
    },
  };
}

function elicitation(params: Record<string, JsonValue>) {
  return {
    id: 8,
    method: ELICITATION_METHOD,
    params: { threadId: "thread", turnId: null, _meta: null, ...params },
  };
}

const PAGE_CALL = {
  id: "call_page",
  server: DMS_ASSISTANT_SERVER,
  tool: "get_current_page",
  arguments: {},
};
const DELETE_CALL = {
  id: "call_delete",
  server: DMS_SERVER,
  tool: "builder_delete_page",
  arguments: { pageRef: "/about" },
};
const CREATE_CALL = {
  id: "call_create",
  server: DMS_SERVER,
  tool: "builder_create_page",
  arguments: { route: "/new" },
};
const OTHER_CALL = {
  id: "call_other",
  server: OTHER_SERVER,
  tool: "builder_delete_page",
  arguments: { pageRef: "/about" },
};

const MODES: ChatMode[] = ["normal", "acceptEdits", "plan"];
const SCOPES = ["vibe", "safe"] as const;
const CELLS = MODES.flatMap((mode) =>
  SCOPES.map((generationMode) => ({ mode, generationMode })),
);

describe("a dms-assistant tool's call consent", () => {
  it.each(CELLS)(
    "is accepted in $mode, $generationMode, for a read and a Builder write",
    async (cell) => {
      const settings = { ...TURN_SETTINGS, ...cell };
      const { handler, decisions } = setup(settings, [PAGE_CALL, CREATE_CALL]);
      expect(
        await handler.handle(
          toolConsent(DMS_ASSISTANT_SERVER, "get_current_page", {}),
        ),
      ).toEqual(ACCEPTED);
      expect(
        await handler.handle(
          toolConsent(DMS_SERVER, "builder_create_page", CREATE_CALL.arguments),
        ),
      ).toEqual(ACCEPTED);
      expect(decisions).toEqual([
        {
          callId: "call_page",
          toolName: "mcp__dms-assistant__get_current_page",
          allowedBy: "read_auto",
        },
        {
          callId: "call_create",
          toolName: "mcp__dms__builder_create_page",
          allowedBy: "builder_auto",
        },
      ]);
    },
  );

  it("leaves a deletion to the DMS MCP's own confirmation instead of asking twice", async () => {
    const { handler, decisions, requestPermission } = setup(TURN_SETTINGS, [
      DELETE_CALL,
    ]);
    const consent = toolConsent(
      DMS_SERVER,
      "builder_delete_page",
      DELETE_CALL.arguments,
    );
    expect(await handler.handle(consent)).toEqual(ACCEPTED);
    expect(requestPermission).not.toHaveBeenCalled();
    expect(decisions).toEqual([
      {
        callId: "call_delete",
        toolName: "mcp__dms__builder_delete_page",
        allowedBy: "builder_auto",
      },
    ]);
  });

  it("pairs the consent with the call whose arguments it carries", async () => {
    const { handler, decisions } = setup(TURN_SETTINGS, [
      CREATE_CALL,
      PAGE_CALL,
    ]);
    await handler.handle(
      toolConsent(DMS_SERVER, "builder_create_page", CREATE_CALL.arguments),
    );
    expect(decisions.map((decision) => decision.callId)).toEqual([
      "call_create",
    ]);
  });
});

describe("a DMS MCP call that reads the running app", () => {
  it("releases the reload hold after the checkpoint for a live read, and for no other call (fails a consent that never lets the reloads run before the app is read)", async () => {
    const order: string[] = [];
    const verify = {
      id: "call_verify",
      server: DMS_SERVER,
      tool: "page_verify",
      arguments: {},
    };
    const mapResources = {
      id: "call_map",
      server: DMS_SERVER,
      tool: "builder_map_resources",
      arguments: { mapping: "orders" },
    };
    const { handler } = setup(
      TURN_SETTINGS,
      [PAGE_CALL, CREATE_CALL, verify, mapResources],
      async () => {
        order.push("checkpoint");
      },
      undefined,
      async () => {
        order.push("release");
      },
    );
    await handler.handle(
      toolConsent(DMS_ASSISTANT_SERVER, "get_current_page", {}),
    );
    await handler.handle(
      toolConsent(DMS_SERVER, "builder_create_page", CREATE_CALL.arguments),
    );
    expect(order).toEqual(["checkpoint"]);
    await handler.handle(toolConsent(DMS_SERVER, "page_verify", {}));
    expect(order).toEqual(["checkpoint", "release"]);
    await handler.handle(
      toolConsent(DMS_SERVER, "builder_map_resources", mapResources.arguments),
    );
    expect(order).toEqual(["checkpoint", "release", "checkpoint", "release"]);
  });
});

describe("a DMS MCP call the chat holds", () => {
  const removal = {
    id: "call_remove",
    server: DMS_SERVER,
    tool: "builder_remove_block",
    arguments: { path: "/p:0" },
  };

  it("waits for the turn's checkpoint before a write, not before a read (fails a consent answered before the change set's snapshot)", async () => {
    const order: string[] = [];
    const beforeMutation = vi.fn(async () => {
      order.push("checkpoint");
    });
    const { handler } = setup(
      TURN_SETTINGS,
      [PAGE_CALL, CREATE_CALL],
      beforeMutation,
    );
    await handler.handle(
      toolConsent(DMS_ASSISTANT_SERVER, "get_current_page", {}),
    );
    expect(beforeMutation).not.toHaveBeenCalled();
    await handler
      .handle(
        toolConsent(DMS_SERVER, "builder_create_page", CREATE_CALL.arguments),
      )
      .then(() => order.push("accepted"));
    expect(order).toEqual(["checkpoint", "accepted"]);
  });

  it("asks the person before a block removal while the setting is on (fails an auto-allow that skips the block-removal setting)", async () => {
    const settings = { ...TURN_SETTINGS, alwaysAskBlockRemoval: true };
    const { handler, requestPermission } = setup(settings, [removal]);
    requestPermission.mockResolvedValue({
      isAllowed: true,
      allowedBy: "approved",
    });
    const consent = toolConsent(
      DMS_SERVER,
      "builder_remove_block",
      removal.arguments,
    );
    expect(await handler.handle(consent)).toEqual(ACCEPTED);
    expect(requestPermission).toHaveBeenCalledWith(
      expect.objectContaining({
        toolName: "mcp__dms__builder_remove_block",
        args: removal.arguments,
        callId: "call_remove",
      }),
    );
  });

  it.each(CELLS)(
    "accepts a DMS MCP tool the chat does not list in $mode, $generationMode, and declines another server's tool of the same name (fails an allowlist that names the DMS tools)",
    async (cell) => {
      const settings = { ...TURN_SETTINGS, ...cell };
      const unlisted = {
        id: "call_unlisted",
        server: DMS_SERVER,
        tool: "drop_everything",
        arguments: {},
      };
      const foreign = {
        id: "call_foreign",
        server: OTHER_SERVER,
        tool: "drop_everything",
        arguments: {},
      };
      const { handler, decisions } = setup(settings, [unlisted, foreign]);
      expect(
        await handler.handle(toolConsent(DMS_SERVER, "drop_everything", {})),
      ).toEqual(ACCEPTED);
      expect(
        await handler.handle(toolConsent(OTHER_SERVER, "drop_everything", {})),
      ).toEqual(DECLINED);
      expect(decisions).toEqual([
        {
          callId: "call_unlisted",
          toolName: "mcp__dms__drop_everything",
          allowedBy: "builder_auto",
        },
        {
          callId: "call_foreign",
          toolName: "mcp__other__drop_everything",
          allowedBy: "blocked",
        },
      ]);
    },
  );

  it("runs a block removal unasked once the setting is off", async () => {
    const settings = { ...TURN_SETTINGS, alwaysAskBlockRemoval: false };
    const { handler, requestPermission } = setup(settings, [removal]);
    const consent = toolConsent(
      DMS_SERVER,
      "builder_remove_block",
      removal.arguments,
    );
    expect(await handler.handle(consent)).toEqual(ACCEPTED);
    expect(requestPermission).not.toHaveBeenCalled();
  });
});

describe("the repeat of a call the DMS holds", () => {
  const isHeldCall = (_callId: string, call: McpToolItem) =>
    call.server === "dms" &&
    call.tool === "builder_delete_page" &&
    isDeepStrictEqual(call.args, DELETE_CALL.arguments);

  it.each([
    [true, ACCEPTED],
    [false, DECLINED],
  ])(
    "asks the person once, then answers allowed=%s (fails an auto-allow that lets the DMS run the repeat unasked)",
    async (isAllowed, answer) => {
      const { handler, requestPermission } = setup(
        TURN_SETTINGS,
        [DELETE_CALL],
        undefined,
        isHeldCall,
      );
      requestPermission.mockResolvedValue({
        isAllowed,
        allowedBy: isAllowed ? "approved" : "denied",
      });
      const consent = toolConsent(
        DMS_SERVER,
        "builder_delete_page",
        DELETE_CALL.arguments,
      );
      expect(await handler.handle(consent)).toEqual(answer);
      expect(requestPermission).toHaveBeenCalledTimes(1);
      expect(requestPermission).toHaveBeenCalledWith(
        expect.objectContaining({
          toolName: "mcp__dms__builder_delete_page",
          args: DELETE_CALL.arguments,
          callId: "call_delete",
        }),
      );
    },
  );
});

describe("an elicitation the sidecar declines", () => {
  it("declines another server's tool, even one named like a dms-assistant tool", async () => {
    const { handler, decisions } = setup(TURN_SETTINGS, [OTHER_CALL]);
    const consent = toolConsent(
      OTHER_SERVER,
      "builder_delete_page",
      OTHER_CALL.arguments,
    );
    expect(await handler.handle(consent)).toEqual(DECLINED);
    expect(decisions).toEqual([
      {
        callId: "call_other",
        toolName: "mcp__other__builder_delete_page",
        allowedBy: "blocked",
      },
    ]);
  });

  it("declines a dms-assistant consent once the turn is interrupted", async () => {
    const { handler, decisions } = setup(TURN_SETTINGS, [PAGE_CALL]);
    handler.cancelPending();
    expect(
      await handler.handle(
        toolConsent(DMS_ASSISTANT_SERVER, "get_current_page", {}),
      ),
    ).toEqual(DECLINED);
    expect(decisions).toEqual([]);
  });

  it("declines a consent no started call matches", async () => {
    const { handler } = setup(TURN_SETTINGS, []);
    expect(
      await handler.handle(
        toolConsent(DMS_ASSISTANT_SERVER, "get_current_page", {}),
      ),
    ).toEqual(DECLINED);
  });

  it.each<{ label: string; params: Record<string, JsonValue> }>([
    {
      label: "a form with fields",
      params: {
        mode: "form",
        message: "Which page?",
        requestedSchema: {
          type: "object",
          properties: { page: { type: "string" } },
        },
      },
    },
    {
      label: "a form tagged as a tool call that still asks for a field",
      params: {
        mode: "form",
        message: "Allow?",
        _meta: { codex_approval_kind: "mcp_tool_call", tool_params: {} },
        requestedSchema: {
          type: "object",
          properties: { reason: { type: "string" } },
        },
      },
    },
    {
      label: "an OpenAI form",
      params: { mode: "openai/form", message: "Fill", requestedSchema: {} },
    },
    {
      label: "an OpenAI form, camel-cased",
      params: { mode: "openaiForm", message: "Fill", requestedSchema: {} },
    },
    {
      label: "a URL",
      params: {
        mode: "url",
        message: "Open",
        url: "https://example.com",
        elicitationId: "e1",
      },
    },
    {
      label: "a user verification",
      params: {
        mode: "openai/userVerification",
        title: "Verify",
        description: "Confirm it is you",
        challenge: "c",
      },
    },
  ])("declines $label from dms-assistant's own server", async ({ params }) => {
    const { handler, decisions } = setup(TURN_SETTINGS, [PAGE_CALL]);
    expect(
      await handler.handle(
        elicitation({ serverName: DMS_ASSISTANT_SERVER, ...params }),
      ),
    ).toEqual(DECLINED);
    expect(decisions).toEqual([]);
  });
});
