import type { CanUseTool } from "@anthropic-ai/claude-agent-sdk";
import type { ProviderSessionContext } from "../../agent/provider.js";
import {
  SDK_INCLUDE_PARTIAL_MESSAGES,
  SDK_SETTING_SOURCES_ISOLATED,
} from "../../constants/claude.js";
import { isAnalystToolName, MCP_SERVER_KEY } from "../../constants/mcp.js";
import { SDK_PERMISSION_BEHAVIOR } from "../../constants/permissions.js";
import { ANALYST_SYSTEM_PROMPT } from "../../prompts/analyst.js";
import { toolItemOfInput } from "../tool-items.js";
import { resolveModelOptions } from "./config.js";
import type {
  SessionOptions,
  SessionOptionsBuilder,
} from "./session-options.js";
import { resolveClaudeBinary } from "./resolve-binary.js";
import { sessionClaudeEnv } from "./session-env.js";
import { SDK_SESSION_SETTINGS } from "./session-settings.js";

const ANALYST_DENIAL = "Analyst can only read data through its own tools.";

function analystCanUseTool(ctx: ProviderSessionContext): CanUseTool {
  return (toolName, input, options) => {
    if (!isAnalystToolName(toolName)) {
      ctx.onToolDecision?.({
        callId: options.toolUseID,
        toolName,
        allowedBy: "blocked",
      });
      return Promise.resolve({
        behavior: SDK_PERMISSION_BEHAVIOR.DENY,
        message: ANALYST_DENIAL,
      });
    }
    const item = toolItemOfInput(toolName, input);
    if (item.type === "mcp_tool") {
      ctx.onToolAnnounced?.(options.toolUseID, item);
    }
    if (ctx.isMemberConfirmed?.(toolName) !== true) {
      ctx.onToolDecision?.({
        callId: options.toolUseID,
        toolName,
        allowedBy: "read_auto",
      });
    }
    return Promise.resolve({
      behavior: SDK_PERMISSION_BEHAVIOR.ALLOW,
      updatedInput: input,
    });
  };
}

/**
 * An Analyst session: its own system prompt, no built-in tool at all (no
 * files, shell, web, skills or subagents), no MCP server but its own (not the
 * DMS MCP server), and no settings, CLAUDE.md, hook or plugin read from disk.
 */
export const buildAnalystSessionOptions: SessionOptionsBuilder = async (
  config,
  ctx,
  _live,
  _writeGroups,
  abortController,
) => {
  const options: SessionOptions = {
    systemPrompt: ANALYST_SYSTEM_PROMPT,
    tools: [],
    strictMcpConfig: true,
    settingSources: SDK_SETTING_SOURCES_ISOLATED,
    settings: SDK_SESSION_SETTINGS,
    includePartialMessages: SDK_INCLUDE_PARTIAL_MESSAGES,
    permissionMode: "default",
    canUseTool: analystCanUseTool(ctx),
    mcpServers:
      ctx.mcpServer === undefined ? {} : { [MCP_SERVER_KEY]: ctx.mcpServer },
    ...resolveModelOptions(ctx.settings),
    abortController,
    env: await sessionClaudeEnv(config.stateDir, ctx),
  };
  const claudeBinary = resolveClaudeBinary();
  return claudeBinary === undefined
    ? options
    : { ...options, pathToClaudeCodeExecutable: claudeBinary };
};
