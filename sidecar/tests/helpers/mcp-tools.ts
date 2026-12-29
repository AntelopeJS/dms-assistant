import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { Tool } from "@modelcontextprotocol/sdk/types.js";
import { UNKNOWN_PAGE_PATH } from "../../src/constants/host-state.js";
import { buildMcpServer } from "../../src/mcp/http-binding.js";
import { createAiMcpServer } from "../../src/mcp/sdk-binding.js";
import { buildToolDefinitions } from "../../src/mcp/tool-definitions.js";
import type { AiMcpServerDeps } from "../../src/mcp/types.js";
import { INERT_DMS_DATA } from "./dms-data.js";

/** Deps for the chat's own MCP server that answer nothing. */
export function buildDeps(): AiMcpServerDeps {
  return {
    getCurrentPage: () => ({ path: UNKNOWN_PAGE_PATH }),
    registry: {
      getRegistry: async () => [],
      getStaleSinceMs: () => null,
      invalidate: () => {},
    },
    scanner: {
      scan: async () => ({ importersByFile: new Map() }),
    },
    hostProjectRoot: "/tmp/host",
    dmsData: INERT_DMS_DATA,
    sendToHost: () => {},
    waitForLanding: async () => null,
    conversationId: "conv-tools",
    requestQuestion: async () => null,
  };
}

/** Runs `use` with an in-memory MCP client connected to `server`. */
export async function withConnectedClient<T>(
  server: McpServer,
  use: (client: Client) => Promise<T>,
): Promise<T> {
  const client = new Client({ name: "mcp-tools", version: "0.0.0" });
  const [clientTransport, serverTransport] =
    InMemoryTransport.createLinkedPair();
  await Promise.all([
    server.connect(serverTransport),
    client.connect(clientTransport),
  ]);
  try {
    return await use(client);
  } finally {
    await client.close();
  }
}

/** The tools a server lists to an MCP client, as the model receives them. */
export async function listTools(server: McpServer): Promise<Tool[]> {
  return withConnectedClient(server, async (client) => {
    return (await client.listTools()).tools;
  });
}

export function isMcpServer(
  value: ReturnType<typeof createAiMcpServer>["instance"],
): value is McpServer {
  return (
    typeof value === "object" &&
    value !== null &&
    "connect" in value &&
    typeof value.connect === "function"
  );
}

function sdkServer(): McpServer {
  const { instance } = createAiMcpServer(buildDeps());
  if (!isMcpServer(instance)) {
    throw new Error("the SDK server is not an McpServer");
  }
  return instance;
}

/** The chat's MCP server through each binding: Claude's in-process one and the HTTP one Codex reaches. */
export const BINDINGS: [string, () => McpServer][] = [
  ["the Claude SDK binding", sdkServer],
  ["the HTTP binding", () => buildMcpServer(buildToolDefinitions(buildDeps()))],
];
