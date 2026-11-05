import type { AnyMcpToolDefinition } from "./define-tool.js";
import { buildAskUserTool } from "./tools/ask-user.js";
import { buildFindPagesUsingTool } from "./tools/find-pages-using.js";
import { buildGetCurrentPageTool } from "./tools/get-current-page.js";
import { buildNavigateToPageTool } from "./tools/navigate-to-page.js";
import type { AiMcpServerDeps } from "./types.js";

/**
 * The tools of the chat's own `dms-assistant` MCP server. Every other MCP tool the
 * agent sees comes from the DMS MCP server.
 */
export function buildToolDefinitions(
  deps: AiMcpServerDeps,
): AnyMcpToolDefinition[] {
  return [
    buildGetCurrentPageTool(deps.getCurrentPage),
    buildFindPagesUsingTool({
      registry: deps.registry,
      scanner: deps.scanner,
      hostProjectRoot: deps.hostProjectRoot,
      getCurrentPage: deps.getCurrentPage,
    }),
    buildNavigateToPageTool({
      sendToHost: deps.sendToHost,
      waitForLanding: deps.waitForLanding,
      registry: deps.registry,
      getCurrentPage: deps.getCurrentPage,
    }),
    buildAskUserTool({
      conversationId: deps.conversationId,
      requestQuestion: deps.requestQuestion,
    }),
  ];
}

/**
 * The tools Analyst reads the signed-in user's data with: none yet. This is
 * the one place they plug in; until then an Analyst turn can only ask the user.
 */
export function buildAnalystDataToolDefinitions(
  _deps: AiMcpServerDeps,
): AnyMcpToolDefinition[] {
  return [];
}

/**
 * Analyst's whole tool list: its data tools, and asking the user. No file,
 * shell, web, Builder, page or database-catalog tool is ever among them.
 */
export function buildAnalystToolDefinitions(
  deps: AiMcpServerDeps,
): AnyMcpToolDefinition[] {
  return [
    ...buildAnalystDataToolDefinitions(deps),
    buildAskUserTool({
      conversationId: deps.conversationId,
      requestQuestion: deps.requestQuestion,
    }),
  ];
}
