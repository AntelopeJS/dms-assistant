import { z } from "zod";
import {
  HTTP_SERVER_TYPE,
  MCP_CLIENT_NAME,
  MCP_CLIENT_VERSION,
} from "./constants.mjs";

export const McpServerSchema = z.looseObject({
  name: z.string(),
  type: z.string().optional(),
  url: z.string().optional(),
  headers: z
    .array(z.object({ name: z.string(), value: z.string() }))
    .optional(),
});

/** @typedef {z.infer<typeof McpServerSchema>} McpServer */

const ToolResultSchema = z.looseObject({
  isError: z.boolean().optional(),
  content: z
    .array(z.looseObject({ type: z.string(), text: z.string().optional() }))
    .optional(),
});

/**
 * @typedef {object} McpOutcome
 * @property {string} text
 * @property {boolean} isError
 */

/**
 * @param {readonly McpServer[]} servers
 * @param {string} serverName
 * @param {string} tool
 * @param {Record<string, unknown>} args
 * @returns {Promise<McpOutcome>}
 */
export async function callMcpTool(servers, serverName, tool, args) {
  const server = servers.find(
    (candidate) =>
      candidate.name === serverName &&
      candidate.type === HTTP_SERVER_TYPE &&
      candidate.url !== undefined,
  );
  if (server?.url === undefined) {
    return {
      text: `mock-acp: no HTTP MCP server ${serverName}`,
      isError: true,
    };
  }
  const { Client } = await import("@modelcontextprotocol/sdk/client/index.js");
  const { StreamableHTTPClientTransport } =
    await import("@modelcontextprotocol/sdk/client/streamableHttp.js");
  const client = new Client({
    name: MCP_CLIENT_NAME,
    version: MCP_CLIENT_VERSION,
  });
  try {
    const headers = Object.fromEntries(
      (server.headers ?? []).map((header) => [header.name, header.value]),
    );
    await client.connect(
      new StreamableHTTPClientTransport(new URL(server.url), {
        requestInit: { headers },
      }),
    );
    const result = ToolResultSchema.parse(
      await client.callTool({ name: tool, arguments: args }),
    );
    const text = (result.content ?? [])
      .map((block) => block.text ?? "")
      .join("\n");
    return { text, isError: result.isError === true };
  } catch (error) {
    return {
      text: error instanceof Error ? error.message : String(error),
      isError: true,
    };
  } finally {
    await client.close().catch(() => undefined);
  }
}
