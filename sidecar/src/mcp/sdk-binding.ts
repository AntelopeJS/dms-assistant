import { MCP_SERVER_NAME, MCP_SERVER_TYPE_SDK } from "../constants/mcp.js";
import type { AnyMcpToolDefinition } from "./define-tool.js";
import { buildMcpServer } from "./http-binding.js";
import {
  buildAnalystToolDefinitions,
  buildToolDefinitions,
} from "./tool-definitions.js";
import type { AiMcpServer, AiMcpServerDeps } from "./types.js";

function toSdkServer(
  definitions: readonly AnyMcpToolDefinition[],
): AiMcpServer {
  return {
    type: MCP_SERVER_TYPE_SDK,
    name: MCP_SERVER_NAME,
    instance: buildMcpServer(definitions),
  };
}

/**
 * The in-process binding: the neutral tool definitions as the server config the
 * Claude SDK takes. It is built without the SDK, which only a Claude session
 * loads. http-binding.ts serves the same definitions to Codex over loopback
 * HTTP because its agent runs out of process.
 */
export function createAiMcpServer(deps: AiMcpServerDeps): AiMcpServer {
  return toSdkServer(buildToolDefinitions(deps));
}

/** Analyst's in-process server: ask_user and the DMS's member tools, nothing else. */
export function createAnalystMcpServer(deps: AiMcpServerDeps): AiMcpServer {
  const server = toSdkServer(buildAnalystToolDefinitions(deps));
  deps.dataTools?.attach(server.instance);
  return server;
}
