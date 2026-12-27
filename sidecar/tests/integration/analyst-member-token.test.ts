import { once } from "node:events";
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
import { type Deferred, defer } from "../helpers/deferred.js";
import { CODEX_FIXTURE, codexScript } from "../helpers/provider-fixtures.js";
import {
  createCollector,
  isTerminal,
  openChat,
  requireValue,
  sendHello,
  sendUserMessage,
  sendWire,
  startWsHarness,
  waitForHandled,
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
    callTool: async () => ({
      model: { content: [{ type: "text", text: "{}" }] },
      user: [],
    }),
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
      return {
        model: { content: [{ type: "text", text: '{"pages":[]}' }] },
        user: [],
      };
    },
  };
}

function strictDmsData(): DmsDataClient {
  return {
    forget: () => undefined,
    listTools: async () => [LIST_PAGES],
    callTool: async () => ({
      model: {
        content: [{ type: "text", text: '{"delivery":"user","structure":{}}' }],
      },
      user: ['{"result":"ONLY-THE-USER-SEES-THIS"}'],
    }),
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

async function connectAnalyst(port: number, user = "ada"): Promise<Chat> {
  const client = await openChat(port);
  const collector = createCollector(client, WAIT_TIMEOUT_MS);
  sendWire(client, {
    type: "actor",
    userId: user,
    name: user,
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

  it(
    "shows a value the DMS addressed to the user in the chat and stores it in the transcript (fails a sidecar that drops it, or that keeps it only live so a reload loses it)",
    async () => {
      const { port } = await startProduction([], strictDmsData());
      const ada = await connectAnalyst(port);
      sendWire(ada.client, {
        type: "member_token",
        token: TOKEN,
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
      });
      expect(await runTurn(ada, "c-strict")).toBe("run_done");
      const [live, ...others] = ada.collector.events.filter(
        (e) => e.type === "data_result",
      );
      expect(others).toEqual([]);
      expect(live).toMatchObject({
        conversationId: "c-strict",
        callId: "call_pages",
        content: '{"result":"ONLY-THE-USER-SEES-THIS"}',
      });
      sendHello(ada.client, "c-strict");
      const snapshot = await ada.collector.next(
        (e) => e.type === "conversation_snapshot",
      );
      const stored = snapshot.messages?.filter((m) => m.role === "data_result");
      expect(stored).toMatchObject([
        {
          content: '{"result":"ONLY-THE-USER-SEES-THIS"}',
          callId: "call_pages",
        },
      ]);
    },
    TEST_TIMEOUT_MS,
  );
});

/** A `/dms/mcp` whose tools a conversation gets only once `listing` resolves. */
function heldDmsData(
  calls: RelayedCall[],
  asked: Deferred,
  listing: Deferred,
): DmsDataClient {
  return {
    ...recordingDmsData(calls),
    listTools: async ({ sessionId }) => {
      if (sessionId !== RELOADED) return [LIST_PAGES];
      asked.resolve();
      await listing.promise;
      return [LIST_PAGES];
    },
  };
}

function sendToken(client: WebSocket, token: string): void {
  sendWire(client, {
    type: "member_token",
    token,
    scope: "read",
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
  });
}

async function closeStream(chat: Chat): Promise<void> {
  chat.client.close();
  await once(chat.client, "close");
}

const RELOADED = "c-reloaded";

describe("a page reloaded while its Analyst turn runs", () => {
  it.each(["before", "after"] as const)(
    "gives the turn the new page's token when it opens %s the old one closes (fails a turn that keeps the token of the closed stream, which is revoked)",
    async (order) => {
      const calls: RelayedCall[] = [];
      const asked = defer();
      const listing = defer();
      const { port } = await startProduction(
        calls,
        heldDmsData(calls, asked, listing),
      );
      const old = await connectAnalyst(port);
      sendToken(old.client, "dmsm_old-page");
      sendHello(old.client, RELOADED);
      sendUserMessage(old.client, RELOADED, "Which pages can I see?");
      await asked.promise;

      if (order === "after") await closeStream(old);
      const reloaded = await connectAnalyst(port);
      sendToken(reloaded.client, "dmsm_new-page");
      sendHello(reloaded.client, RELOADED);
      await waitForHandled(reloaded.client, reloaded.collector);
      if (order === "before") await closeStream(old);
      await waitForHandled(reloaded.client, reloaded.collector);
      listing.resolve();

      await reloaded.collector.next(isTerminal);
      expect(calls.map((call) => call.token)).toEqual(["dmsm_new-page"]);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "leaves the turn's token alone when another person opens a page (fails a turn handed to whoever connects next)",
    async () => {
      const calls: RelayedCall[] = [];
      const asked = defer();
      const listing = defer();
      const { port } = await startProduction(
        calls,
        heldDmsData(calls, asked, listing),
      );
      const ada = await connectAnalyst(port);
      sendToken(ada.client, "dmsm_ada");
      sendHello(ada.client, RELOADED);
      sendUserMessage(ada.client, RELOADED, "Which pages can I see?");
      await asked.promise;
      await closeStream(ada);
      const grace = await connectAnalyst(port, "grace");
      sendToken(grace.client, "dmsm_grace");
      await waitForHandled(grace.client, grace.collector);
      const services = requireValue(harness?.bridge.services);
      const ended = services.pendingQueue.whenDrained(RELOADED);
      listing.resolve();
      await ended;
      expect(calls.map((call) => call.token)).toEqual(["dmsm_ada"]);
    },
    TEST_TIMEOUT_MS,
  );
});
