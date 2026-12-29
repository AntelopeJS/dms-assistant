import { describe, expect, it } from "vitest";
import {
  MCP_SERVER_NAME,
  MCP_SERVER_TYPE_SDK,
  MCP_SERVER_VERSION,
} from "../../src/constants/mcp.js";
import { createAiMcpServer } from "../../src/mcp/sdk-binding.js";
import {
  buildDeps,
  isMcpServer,
  listTools,
  withConnectedClient,
} from "../helpers/mcp-tools.js";

function requireServer(server: ReturnType<typeof createAiMcpServer>) {
  if (!isMcpServer(server.instance)) {
    throw new Error("the SDK server is not an McpServer");
  }
  return server.instance;
}

describe("createAiMcpServer", () => {
  it("returns an sdk-typed MCP server config with the configured name", () => {
    const server = createAiMcpServer(buildDeps());
    expect(server.type).toBe(MCP_SERVER_TYPE_SDK);
    expect(server.name).toBe(MCP_SERVER_NAME);
    expect(server.instance).toBeDefined();
  });

  it("serves only the chat's own tools (fails a server that still lists a tool the DMS MCP serves)", async () => {
    const listed = (
      await listTools(requireServer(createAiMcpServer(buildDeps())))
    ).map((tool) => tool.name);
    expect([...listed].sort()).toEqual([
      "ask_user",
      "find_pages_using",
      "get_current_page",
      "navigate_to_page",
    ]);
  });

  it("uses the configured server version metadata", async () => {
    const server = createAiMcpServer(buildDeps());
    const version = await withConnectedClient(
      requireServer(server),
      async (client) => {
        return client.getServerVersion()?.version;
      },
    );
    expect(version).toBe(MCP_SERVER_VERSION);
  });
});
