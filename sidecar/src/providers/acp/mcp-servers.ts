import type { ProviderSessionContext } from "../../agent/provider.js";
import { ACP_AGENTS, type AcpAgentName } from "../../constants/acp-agents.js";
import {
  ACP_HTTP_MCP_UNSUPPORTED_MESSAGE,
  ACP_LOG_PREFIX,
  ACP_MCP_AUTHORIZATION_HEADER,
  ACP_MCP_BEARER_PREFIX,
} from "../../constants/acp.js";
import {
  ASK_USER_ALIAS_TOOL_NAME,
  ASK_USER_TOOL_NAME,
  DMS_MCP_SERVER_KEY,
  MCP_SERVER_KEY,
} from "../../constants/mcp.js";
import type { AnyMcpToolDefinition } from "../../mcp/define-tool.js";
import {
  type DmsMcpAccess,
  dmsMcpAccessFor,
  dmsMcpLaunch,
} from "../../mcp/dms-server.js";
import type { McpHttpRegistry } from "../../mcp/http-binding.js";
import { buildToolDefinitions } from "../../mcp/tool-definitions.js";
import type { AiMcpServerDeps } from "../../mcp/types.js";
import type { SkillCatalogItem } from "../../skills/build-catalog.js";
import type { AgentCapabilities } from "./schemas.js";
import type { AcpMcpServer } from "./session.js";

/** The DMS MCP server, started by the agent over stdio, with the access the conversation's scope gives. */
function dmsMcpServer(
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
function chatMcpServer(url: string, token: string): AcpMcpServer {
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

function toolDefinitionsWithAlias(
  deps: AiMcpServerDeps,
): AnyMcpToolDefinition[] {
  return buildToolDefinitions(deps).map((definition) =>
    definition.name === ASK_USER_TOOL_NAME
      ? { ...definition, name: ASK_USER_ALIAS_TOOL_NAME }
      : definition,
  );
}

/** What the chat's own MCP endpoint is reached through, and whose agent it is for. */
export interface McpServerSources {
  agent: AcpAgentName;
  mcpHttpRegistry: McpHttpRegistry;
  getMcpUrl: () => string;
  createMcpDeps: (conversationId: string) => AiMcpServerDeps;
}

/** The servers an agent is asked to start, what releases them, and the skills the chat's tools serve it. */
export interface McpServers {
  servers: AcpMcpServer[];
  releaseMcp: () => Promise<void>;
  /** Empty when the agent is given no chat tools, and so no `load_skill`. */
  servedSkills: readonly SkillCatalogItem[];
}

/**
 * The servers the agent is asked to start: the DMS over stdio, with the
 * access the conversation's scope gives, and the chat's own tools over HTTP
 * when the agent declares it takes them, `load_skill` among them for the
 * skills given. An agent that does not is left without the chat's tools, and
 * the log says so each time a session opens.
 */
export async function mcpServersFor(
  sources: McpServerSources,
  ctx: ProviderSessionContext,
  capabilities: AgentCapabilities,
  skills: readonly SkillCatalogItem[],
): Promise<McpServers> {
  const access = dmsMcpAccessFor(ctx.settings);
  const servers = [dmsMcpServer(ctx.hostProjectRoot, access)];
  if (!capabilities.mcpHttp) {
    console.warn(
      `${ACP_LOG_PREFIX} ${ACP_AGENTS[sources.agent].label} ${ACP_HTTP_MCP_UNSUPPORTED_MESSAGE}`,
    );
    return {
      servers,
      releaseMcp: () => Promise.resolve(),
      servedSkills: [],
    };
  }
  const token = await sources.mcpHttpRegistry.register(
    { ...sources.createMcpDeps(ctx.conversationId), skills },
    ACP_AGENTS[sources.agent].hidesAskUser
      ? toolDefinitionsWithAlias
      : undefined,
  );
  servers.push(chatMcpServer(sources.getMcpUrl(), token));
  return {
    servers,
    releaseMcp: () => sources.mcpHttpRegistry.release(ctx.conversationId),
    servedSkills: skills,
  };
}
