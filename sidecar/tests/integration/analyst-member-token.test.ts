import { afterEach, describe, expect, it } from "vitest";
import type WebSocket from "ws";
import { z } from "zod";
import {
  ANALYST_EXECUTE_ACTION_TOOL_NAME,
  ANALYST_LIST_ACTIONS_TOOL_NAME,
  ANALYST_LIST_PAGES_TOOL_NAME,
  MEMBER_TOKEN_REQUEST_TYPE,
} from "../../src/constants/analyst.js";
import type {
  DmsDataClient,
  DmsListedTool,
} from "../../src/mcp/dms-data-client.js";
import { rawDataToText } from "../../src/server/raw-data.js";
import { CODEX_FIXTURE, codexScript } from "../helpers/provider-fixtures.js";
import {
  createCollector,
  isTerminal,
  openChat,
  sendHello,
  sendUserMessage,
  sendWire,
  startWsHarness,
  type WireCollector,
  type WsHarness,
} from "../helpers/ws-harness.js";

const WAIT_TIMEOUT_MS = 15_000;
const TEST_TIMEOUT_MS = 30_000;
const TOKEN = "dmsm_issued-for-ada";

interface RelayedCall {
  name: string;
  token: string;
  sessionId: string;
}

interface Chat {
  client: WebSocket;
  collector: WireCollector;
}

let harness: WsHarness | null = null;

afterEach(async () => {
  await harness?.close();
  harness = null;
  CODEX_FIXTURE.reset();
  delete process.env.MOCK_CODEX_SCRIPT;
});

const READ_TOKEN = "dmsm_read";
const WRITE_TOKEN = "dmsm_write";

function listed(name: string, readOnly: boolean): DmsListedTool {
  return {
    name,
    description: name,
    inputSchema: { type: "object", properties: {} },
    readOnly,
  };
}

const LIST_PAGES = listed(ANALYST_LIST_PAGES_TOOL_NAME, true);

/**
 * A `/dms/mcp` serving a member who may act: the read-only action tools to
 * any token, and `execute_action` only to a read-write one.
 */
function actingDmsData(listedWith: string[]): DmsDataClient {
  return {
    forget: () => undefined,
    listTools: async ({ token }) => {
      listedWith.push(token);
      const actions = [listed(ANALYST_LIST_ACTIONS_TOOL_NAME, true)];
      if (token === WRITE_TOKEN) {
        actions.push(listed(ANALYST_EXECUTE_ACTION_TOOL_NAME, false));
      }
      return [LIST_PAGES, ...actions];
    },
    callTool: async () => ({ content: [{ type: "text", text: "{}" }] }),
  };
}

const TokenRequestSchema = z.object({
  type: z.literal(MEMBER_TOKEN_REQUEST_TYPE),
  scope: z.string(),
});

/** The scopes the sidecar asked the backend for on `client`, answering a read-write one with {@link WRITE_TOKEN}. */
function answerTokenRequests(client: WebSocket): string[] {
  const asked: string[] = [];
  client.on("message", (data) => {
    const request = TokenRequestSchema.safeParse(
      JSON.parse(rawDataToText(data)),
    );
    if (!request.success) return;
    asked.push(request.data.scope);
    if (request.data.scope !== "read-write") return;
    sendWire(client, {
      type: "member_token",
      token: WRITE_TOKEN,
      scope: "read-write",
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    });
  });
  return asked;
}

function recordingDmsData(calls: RelayedCall[]): DmsDataClient {
  return {
    forget: () => undefined,
    listTools: async () => [LIST_PAGES],
    callTool: async (name, _args, caller) => {
      calls.push({ name, token: caller.token, sessionId: caller.sessionId });
      return { content: [{ type: "text", text: '{"pages":[]}' }] };
    },
  };
}

async function startProduction(
  calls: RelayedCall[],
  dmsData: DmsDataClient = recordingDmsData(calls),
): Promise<WsHarness> {
  CODEX_FIXTURE.use("simple");
  process.env.MOCK_CODEX_SCRIPT = codexScript("mcp-data-list-pages.jsonl");
  harness = await startWsHarness({
    provider: "codex",
    isDevelopment: false,
    dmsData,
  });
  return harness;
}

async function connectAnalyst(port: number): Promise<Chat> {
  const client = await openChat(port);
  const collector = createCollector(client, WAIT_TIMEOUT_MS);
  sendWire(client, {
    type: "actor",
    userId: "ada",
    name: "ada",
    tenantId: "default",
    isOwner: false,
    modes: ["analyst"],
  });
  return { client, collector };
}

async function runTurn(chat: Chat, conversationId: string): Promise<string> {
  sendHello(chat.client, conversationId);
  sendUserMessage(chat.client, conversationId, "Which pages can I see?");
  const end = await chat.collector.next(
    (e) => isTerminal(e) && e.conversationId === conversationId,
  );
  return end.type;
}

describe("an Analyst-only user's member token in production", () => {
  it(
    "reaches the data relay, which calls /dms/mcp with it and the conversation as the MCP session",
    async () => {
      const calls: RelayedCall[] = [];
      const { port } = await startProduction(calls);
      const ada = await connectAnalyst(port);
      sendWire(ada.client, {
        type: "member_token",
        token: TOKEN,
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
      });
      expect(await runTurn(ada, "c-token")).toBe("run_done");
      expect(calls).toEqual([
        {
          name: ANALYST_LIST_PAGES_TOOL_NAME,
          token: TOKEN,
          sessionId: "c-token",
        },
      ]);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "asks the backend for a read-write token only once /dms/mcp lists the action tools to a read token, and lists them again with it (fails a sidecar that keeps the read token, so execute_action never reaches the agent)",
    async () => {
      const listedWith: string[] = [];
      const { port } = await startProduction([], actingDmsData(listedWith));
      const ada = await connectAnalyst(port);
      const asked = answerTokenRequests(ada.client);
      sendWire(ada.client, {
        type: "member_token",
        token: READ_TOKEN,
        scope: "read",
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
      });
      expect(await runTurn(ada, "c-act")).toBe("run_done");
      expect(asked).toEqual(["read-write"]);
      expect(listedWith).toEqual([READ_TOKEN, READ_TOKEN, WRITE_TOKEN]);
      expect(
        ada.collector.events.filter((e) => e.type === "analyst_actions"),
      ).toEqual([{ type: "analyst_actions", canAct: true }]);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "asks for no other token when /dms/mcp lists no action tool (fails a sidecar that asks every member for a read-write token)",
    async () => {
      const { port } = await startProduction([]);
      const ada = await connectAnalyst(port);
      const asked = answerTokenRequests(ada.client);
      sendWire(ada.client, {
        type: "member_token",
        token: READ_TOKEN,
        scope: "read",
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
      });
      expect(await runTurn(ada, "c-read")).toBe("run_done");
      expect(asked).toEqual([]);
      expect(
        ada.collector.events.filter((e) => e.type === "analyst_actions"),
      ).toEqual([{ type: "analyst_actions", canAct: false }]);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "reads nothing when the backend sent no token",
    async () => {
      const calls: RelayedCall[] = [];
      const { port } = await startProduction(calls);
      const ada = await connectAnalyst(port);
      expect(await runTurn(ada, "c-none")).toBe("run_done");
      expect(calls).toEqual([]);
    },
    TEST_TIMEOUT_MS,
  );
});
