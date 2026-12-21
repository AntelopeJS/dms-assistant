import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { describe, expect, it } from "vitest";
import { UNKNOWN_PAGE_PATH } from "../../src/constants/host-state.js";
import {
  ASK_USER_TOOL_NAME,
  isAnalystToolName,
} from "../../src/constants/mcp.js";
import type {
  DmsCaller,
  DmsDataClient,
  DmsListedTool,
} from "../../src/mcp/dms-data-client.js";
import {
  createAiMcpServer,
  createAnalystMcpServer,
} from "../../src/mcp/sdk-binding.js";
import {
  createDataToolMirror,
  type DataToolMirror,
} from "../../src/mcp/tools/data-mirror.js";
import type { AiMcpServerDeps, TurnAsker } from "../../src/mcp/types.js";

const LIST_PAGES: DmsListedTool = {
  name: "data_list_pages",
  title: "List data pages",
  description: "Lists the pages.",
  inputSchema: { type: "object", properties: {}, additionalProperties: false },
  readOnly: true,
};
const EXECUTE: DmsListedTool = {
  name: "execute_action",
  description: "Runs a proposal.",
  inputSchema: {
    type: "object",
    properties: { proposalId: { type: "string" } },
    required: ["proposalId"],
    additionalProperties: false,
  },
  readOnly: false,
};

interface FakeDms {
  client: DmsDataClient;
  calls: Array<{ name: string; args: unknown; caller: DmsCaller }>;
  listing: { tools: DmsListedTool[] | undefined };
}

function fakeDms(tools: DmsListedTool[]): FakeDms {
  const calls: FakeDms["calls"] = [];
  const listing: FakeDms["listing"] = { tools };
  return {
    calls,
    listing,
    client: {
      forget: () => undefined,
      listTools: async () => listing.tools,
      callTool: async (name, args, caller) => {
        calls.push({ name, args, caller });
        return { model: { content: [{ type: "text", text: "{}" }] }, user: [] };
      },
    },
  };
}

const ADA: TurnAsker = {
  userId: "ada",
  tenantId: "t1",
  memberToken: "dmsm_ada",
};

function mirrorOf(
  dms: FakeDms,
  asker: () => TurnAsker | undefined = () => ADA,
) {
  return createDataToolMirror({
    client: dms.client,
    conversationId: "conv-1",
    currentAsker: asker,
    answerElicitation: async () => ({ action: "decline" }),
  });
}

function depsWith(dataTools: DataToolMirror): AiMcpServerDeps {
  return {
    getCurrentPage: () => ({ path: UNKNOWN_PAGE_PATH }),
    registry: {
      getRegistry: async () => [],
      getStaleSinceMs: () => null,
      invalidate: () => {},
    },
    scanner: {
      scan: async () => ({ importersByFile: new Map() }),
      invalidate: () => {},
    },
    hostProjectRoot: "/tmp/host",
    dmsData: fakeDms([]).client,
    sendToHost: () => {},
    waitForLanding: async () => null,
    conversationId: "conv-1",
    requestQuestion: async () => null,
    dataTools,
  };
}

async function connected(server: McpServer): Promise<Client> {
  const client = new Client({ name: "mirror-test", version: "0.0.0" });
  const [clientTransport, serverTransport] =
    InMemoryTransport.createLinkedPair();
  await Promise.all([
    server.connect(serverTransport),
    client.connect(clientTransport),
  ]);
  return client;
}

async function namesOn(client: Client): Promise<string[]> {
  const { tools } = await client.listTools();
  return tools.map((tool) => tool.name).sort();
}

function bareServer(): McpServer {
  return new McpServer({ name: "test", version: "0.0.0" });
}

describe("the mirror of the DMS's member tools", () => {
  it("serves exactly what the DMS lists, and drops a tool the DMS stops listing at the next refresh", async () => {
    const dms = fakeDms([LIST_PAGES, EXECUTE]);
    const mirror = mirrorOf(dms);
    await mirror.refresh();
    const server = bareServer();
    mirror.attach(server);
    const client = await connected(server);
    expect(await namesOn(client)).toEqual([
      "data_list_pages",
      "execute_action",
    ]);
    dms.listing.tools = [LIST_PAGES];
    await mirror.refresh();
    expect(await namesOn(client)).toEqual(["data_list_pages"]);
    await client.close();
  });

  it("keeps its list when the DMS cannot be asked, and serves nothing without a member token", async () => {
    const dms = fakeDms([LIST_PAGES]);
    let asker: TurnAsker | undefined = ADA;
    const mirror = mirrorOf(dms, () => asker);
    await mirror.refresh();
    dms.listing.tools = undefined;
    await mirror.refresh();
    expect(mirror.names()).toEqual(["data_list_pages"]);
    asker = undefined;
    await mirror.refresh();
    expect(mirror.names()).toEqual([]);
  });

  it("relays a call with the asker's token and the conversation as the session, with the DMS's own input schema", async () => {
    const dms = fakeDms([EXECUTE]);
    const mirror = mirrorOf(dms);
    await mirror.refresh();
    const server = bareServer();
    mirror.attach(server);
    const client = await connected(server);
    const { tools } = await client.listTools();
    expect(tools[0]?.inputSchema).toMatchObject({
      properties: { proposalId: { type: "string" } },
      required: ["proposalId"],
    });
    await client.callTool({
      name: "execute_action",
      arguments: { proposalId: "p-1" },
    });
    expect(dms.calls).toMatchObject([
      {
        name: "execute_action",
        args: { proposalId: "p-1" },
        caller: { token: "dmsm_ada", sessionId: "conv-1" },
      },
    ]);
    await client.close();
  });

  it("reaches Claude's Analyst server, never Builder's", async () => {
    const dms = fakeDms([EXECUTE]);
    const mirror = mirrorOf(dms);
    await mirror.refresh();
    const analyst = await connected(
      createAnalystMcpServer(depsWith(mirror)).instance,
    );
    const builder = await connected(
      createAiMcpServer(depsWith(mirror)).instance,
    );
    expect(await namesOn(analyst)).toEqual([
      ASK_USER_TOOL_NAME,
      "execute_action",
    ]);
    expect(await namesOn(builder)).not.toContain("execute_action");
    await analyst.close();
    await builder.close();
  });

  it("lets an Analyst session call the tools its own server serves, and neither a Builder chat tool nor another server's", () => {
    expect(isAnalystToolName("mcp__dms-assistant__execute_action")).toBe(true);
    expect(isAnalystToolName("mcp__dms__builder_delete_page")).toBe(false);
    expect(isAnalystToolName("mcp__dms-assistant__")).toBe(false);
    expect(isAnalystToolName("mcp__dms-assistant__get_current_page")).toBe(
      false,
    );
    expect(isAnalystToolName("Bash")).toBe(false);
  });
});

describe("the mirror across servers and calls", () => {
  it("keeps updating a server that was disconnected while another attached, as Claude's cached server after a switch to Codex and back: a mirror that dropped disconnected servers would leave it serving the old list", async () => {
    const dms = fakeDms([LIST_PAGES]);
    const mirror = mirrorOf(dms);
    await mirror.refresh();
    const claude = bareServer();
    mirror.attach(claude);
    const firstTurn = await connected(claude);
    await firstTurn.close();
    const codex = bareServer();
    const detachCodex = mirror.attach(codex);
    detachCodex();
    dms.listing.tools = [LIST_PAGES, EXECUTE];
    await mirror.refresh();
    const backOnClaude = await connected(claude);
    expect(await namesOn(backOnClaude)).toEqual([
      "data_list_pages",
      "execute_action",
    ]);
    await backOnClaude.close();
  });

  it("stops updating a server once it is detached, as a released Codex endpoint", async () => {
    const dms = fakeDms([LIST_PAGES]);
    const mirror = mirrorOf(dms);
    await mirror.refresh();
    const codex = bareServer();
    const detach = mirror.attach(codex);
    const client = await connected(codex);
    detach();
    dms.listing.tools = [LIST_PAGES, EXECUTE];
    await mirror.refresh();
    expect(await namesOn(client)).toEqual(["data_list_pages"]);
    await client.close();
  });

  it("asks with the provider's id for the call and tells which tools the member confirms: a mirror without them would leave the member's answer off the call, and audit execute_action as a read", async () => {
    const dms = fakeDms([LIST_PAGES, EXECUTE]);
    dms.client.callTool = async (_name, _args, caller) => {
      await caller.onElicitation?.({
        message: "Archive?",
        requestedSchema: { type: "object", properties: {} },
      });
      return { model: { content: [{ type: "text", text: "{}" }] }, user: [] };
    };
    const asked: Array<string | undefined> = [];
    const claimed: string[] = [];
    const mirror = createDataToolMirror({
      client: dms.client,
      conversationId: "conv-1",
      currentAsker: () => ADA,
      answerElicitation: async (_request, _asker, callId) => {
        asked.push(callId);
        return { action: "decline" };
      },
      claimCallId: (toolName) => {
        claimed.push(toolName);
        return "call-7";
      },
    });
    await mirror.refresh();
    const server = bareServer();
    mirror.attach(server);
    const client = await connected(server);
    await client.callTool({
      name: "execute_action",
      arguments: { proposalId: "p-1" },
    });
    expect(claimed).toEqual(["execute_action"]);
    expect(asked).toEqual(["call-7"]);
    expect(mirror.isMemberConfirmed("mcp__dms-assistant__execute_action")).toBe(
      true,
    );
    expect(mirror.isMemberConfirmed("data_list_pages")).toBe(false);
    await client.close();
  });
});

describe("a mirror's user-addressed answers", () => {
  const COMPUTE: DmsListedTool = {
    name: "data_compute",
    description: "Computes.",
    inputSchema: { type: "object", properties: {} },
    readOnly: true,
  };

  it("gives the provider only the model's blocks and the user's text to deliverToUser with the claimed call id (fails a mirror that returns the whole answer to the provider, or delivers without the call id)", async () => {
    const dms = fakeDms([COMPUTE]);
    dms.client.callTool = async () => ({
      model: {
        content: [{ type: "text", text: '{"delivery":"user"}' }],
      },
      user: ['{"result":"SECRET-VALUE"}'],
    });
    const delivered: Array<[string, string | undefined]> = [];
    const mirror = createDataToolMirror({
      client: dms.client,
      conversationId: "conv-1",
      currentAsker: () => ADA,
      answerElicitation: async () => ({ action: "decline" }),
      claimCallId: () => "call-9",
      deliverToUser: (text, callId) => delivered.push([text, callId]),
    });
    await mirror.refresh();
    const server = bareServer();
    mirror.attach(server);
    const client = await connected(server);
    const result = await client.callTool({
      name: "data_compute",
      arguments: {},
    });
    expect(JSON.stringify(result)).not.toContain("SECRET-VALUE");
    expect(JSON.stringify(result)).toContain("delivery");
    expect(delivered).toEqual([['{"result":"SECRET-VALUE"}', "call-9"]]);
    await client.close();
  });
});

describe("what a DMS tool mirror tells about actions", () => {
  async function callConfirmed(
    answer: "accept" | "decline",
    isError: boolean,
  ): Promise<string[]> {
    const dms = fakeDms([LIST_PAGES, EXECUTE]);
    dms.client.callTool = async (_name, _args, caller) => {
      await caller.onElicitation?.({
        message: "Archive?",
        requestedSchema: { type: "object", properties: {} },
      });
      return {
        model: { content: [{ type: "text", text: "{}" }], isError },
        user: [],
      };
    };
    const ran: string[] = [];
    const mirror = createDataToolMirror({
      client: dms.client,
      conversationId: "conv-1",
      currentAsker: () => ADA,
      answerElicitation: async () => ({ action: answer }),
      onConfirmedCall: (request) => ran.push(request.message),
    });
    await mirror.refresh();
    const server = bareServer();
    mirror.attach(server);
    const client = await connected(server);
    await client.callTool({
      name: "execute_action",
      arguments: { proposalId: "p-1" },
    });
    await client.close();
    return ran;
  }

  it("reports a call the member confirmed once it returned without error, and no other (fails a mirror that refreshes the dashboard for a declined or failed action)", async () => {
    expect(await callConfirmed("accept", false)).toEqual(["Archive?"]);
    expect(await callConfirmed("accept", true)).toEqual([]);
    expect(await callConfirmed("decline", false)).toEqual([]);
  });

  it("needs a read-write token once the DMS lists list_actions, and a read one otherwise (fails a mirror that asks every member for write access)", async () => {
    const dms = fakeDms([LIST_PAGES]);
    const mirror = mirrorOf(dms);
    await mirror.refresh();
    expect(mirror.neededScope()).toBe("read");
    dms.listing.tools = [LIST_PAGES, { ...LIST_PAGES, name: "list_actions" }];
    await mirror.refresh();
    expect(mirror.neededScope()).toBe("read-write");
  });

  it("serves an asker capped at reading only the read-only tools, and never needs a read-write token for them (fails a mirror that serves execute_action to a scheduled run, or asks it for write access once list_actions is listed)", async () => {
    const dms = fakeDms([
      LIST_PAGES,
      { ...LIST_PAGES, name: "list_actions" },
      EXECUTE,
    ]);
    const mirror = mirrorOf(dms, () => ({ ...ADA, maxScope: "read" }));
    await mirror.refresh();
    const server = bareServer();
    mirror.attach(server);
    const client = await connected(server);
    expect(await namesOn(client)).toEqual(["data_list_pages", "list_actions"]);
    expect(mirror.neededScope()).toBe("read");
    await client.close();
  });
});
