import { afterEach, describe, expect, it } from "vitest";
import type WebSocket from "ws";
import { ANALYST_LIST_PAGES_TOOL_NAME } from "../../src/constants/analyst.js";
import type { DmsDataClient } from "../../src/mcp/dms-data-client.js";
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

function recordingDmsData(calls: RelayedCall[]): DmsDataClient {
  return {
    forget: () => undefined,
    listTools: async () => [
      {
        name: ANALYST_LIST_PAGES_TOOL_NAME,
        description: "Lists the pages.",
        inputSchema: { type: "object", properties: {} },
        readOnly: true,
      },
    ],
    callTool: async (name, _args, caller) => {
      calls.push({ name, token: caller.token, sessionId: caller.sessionId });
      return { content: [{ type: "text", text: '{"pages":[]}' }] };
    },
  };
}

async function startProduction(calls: RelayedCall[]): Promise<WsHarness> {
  CODEX_FIXTURE.use("simple");
  process.env.MOCK_CODEX_SCRIPT = codexScript("mcp-data-list-pages.jsonl");
  harness = await startWsHarness({
    provider: "codex",
    isDevelopment: false,
    dmsData: recordingDmsData(calls),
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
