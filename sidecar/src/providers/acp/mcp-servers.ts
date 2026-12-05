import {
  ACP_HTTP_MCP_UNSUPPORTED_MESSAGE,
  ACP_LOG_PREFIX,
  ACP_MCP_AUTHORIZATION_HEADER,
  ACP_MCP_BEARER_PREFIX,
} from "../../constants/acp.js";
import { DMS_MCP_SERVER_KEY, MCP_SERVER_KEY } from "../../constants/mcp.js";
import { type DmsMcpAccess, dmsMcpLaunch } from "../../mcp/dms-server.js";
import type { AcpMcpServer } from "./session.js";

/** The DMS MCP server, started by the agent over stdio, with the access the conversation's scope gives. */
export function dmsMcpServer(
  hostProjectRoot: string,
  access: DmsMcpAccess,
): AcpMcpServer {
  const launch = dmsMcpLaunch(hostProjectRoot, access);
  return {
    name: DMS_MCP_SERVER_KEY,
    command: launch.command,
    args: launch.args,
    env: [],
  };
}

/** The chat's own tools, reached over HTTP at the conversation's bearer endpoint. */
export function chatMcpServer(url: string, token: string): AcpMcpServer {
  return {
    type: "http",
    name: MCP_SERVER_KEY,
    url,
    headers: [
      {
        name: ACP_MCP_AUTHORIZATION_HEADER,
        value: `${ACP_MCP_BEARER_PREFIX}${token}`,
      },
    ],
  };
}

/** Said once per agent that takes no HTTP MCP server, in the log only. */
export function warnHttpMcpUnsupported(label: string): void {
  console.warn(
    `${ACP_LOG_PREFIX} ${label} ${ACP_HTTP_MCP_UNSUPPORTED_MESSAGE}`,
  );
}
