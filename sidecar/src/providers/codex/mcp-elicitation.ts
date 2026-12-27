import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { isMutatingBuilderItem } from "../../agent/item-kinds.js";
import type { ToolDecision } from "../../agent/provider.js";
import {
  itemArgs,
  type McpToolItem,
  mcpToolName,
} from "../../agent/tool-items.js";
import { isAutoAllowedMcpTool } from "../../constants/mcp.js";
import { JsonValueSchema } from "../../protocol/json.js";
import type { CodexMcpCall } from "./adapter.js";

export const CODEX_MCP_ELICITATION_METHOD = "mcpServer/elicitation/request";

const MCP_TOOL_CALL_APPROVAL_KIND = "mcp_tool_call";

/**
 * The consent Codex asks for before it runs an MCP tool: a form with nothing
 * to fill in, tagged as a tool-call approval. Every other elicitation (a form
 * with fields, an OpenAI form, a URL, a user verification) asks the person for
 * input that only they can give.
 */
const toolCallConsentSchema = z.object({
  serverName: z.string(),
  mode: z.literal("form"),
  message: z.string().catch(""),
  _meta: z.object({
    codex_approval_kind: z.literal(MCP_TOOL_CALL_APPROVAL_KIND),
    tool_params: JsonValueSchema.optional(),
  }),
  requestedSchema: z.object({ properties: z.object({}).strict() }),
});

/** The fields every elicitation mode carries, parsed where the request arrives. */
export const mcpElicitationParamsSchema = z.object({
  serverName: z.string(),
  mode: z.string(),
  message: z.string().optional().catch(undefined),
  _meta: JsonValueSchema.nullish(),
  requestedSchema: JsonValueSchema.optional(),
});

type McpElicitationParams = z.infer<typeof mcpElicitationParamsSchema>;

type ToolCallConsent = z.infer<typeof toolCallConsentSchema>;

/** What the sidecar answers one elicitation with. */
export type ElicitationVerdict =
  | {
      action: "accept";
      callId: string;
      decision: ToolDecision;
      item: McpToolItem;
    }
  | {
      action: "decline";
      reason: string;
      callId?: string;
      decision?: ToolDecision;
    };

/** The tool Codex names in the question of a consent: `Allow … to run tool "x"?`. */
const NAMED_TOOL = /\brun tool "([^"]+)"/;

function isSameCall(a: CodexMcpCall, b: CodexMcpCall): boolean {
  return a.tool === b.tool && isDeepStrictEqual(a.arguments, b.arguments);
}

/**
 * The one call in flight the consent is for: on its server, with the tool its
 * question names when that is one of them, with the arguments it carries, and
 * with no consent answered yet. Undefined when none fits, or when several
 * different ones do. Identical calls take one consent each.
 */
function findCall(
  consent: ToolCallConsent,
  pending: readonly CodexMcpCall[],
  answered: ReadonlySet<string>,
): CodexMcpCall | undefined {
  const onServer = pending.filter((call) => call.server === consent.serverName);
  const tool = NAMED_TOOL.exec(consent.message)?.[1];
  const named = onServer.filter((call) => call.tool === tool);
  const params = consent._meta.tool_params;
  const [first, ...others] = (named.length > 0 ? named : onServer).filter(
    (call) =>
      !answered.has(call.id) &&
      (params === undefined || isDeepStrictEqual(call.arguments, params)),
  );
  if (first === undefined) return undefined;
  return others.every((other) => isSameCall(first, other)) ? first : undefined;
}

/**
 * Accepts the consent for the chat's and the DMS MCP's auto-allowed tools, as
 * the Claude path auto-allows them in every mode and scope: the DMS MCP holds
 * its own risky calls until the agent repeats them, and the permission handler
 * asks the person before that repeat. Declines any other tool, a consent that
 * fits no single call without an entry in `answered`, and any elicitation that asks for user input. `isAllowed`, when given, narrows the
 * accepted tools to the ones the session may run: Analyst passes its own.
 */
export function decideElicitation(
  params: McpElicitationParams | undefined,
  pending: readonly CodexMcpCall[],
  answered: ReadonlySet<string>,
  isAllowed?: (toolName: string) => boolean,
): ElicitationVerdict {
  if (params === undefined) {
    return { action: "decline", reason: "declined a malformed elicitation" };
  }
  const consent = toolCallConsentSchema.safeParse(params);
  if (!consent.success) {
    return {
      action: "decline",
      reason: `declined a ${params.mode} elicitation from MCP server ${params.serverName}: it asks for user input`,
    };
  }
  const call = findCall(consent.data, pending, answered);
  if (call === undefined) {
    return {
      action: "decline",
      reason: `declined a tool call from MCP server ${consent.data.serverName}: no single call in flight matches it`,
    };
  }
  const toolName = mcpToolName(call.server, call.tool);
  if (!(isAllowed?.(toolName) ?? isAutoAllowedMcpTool(toolName))) {
    return {
      action: "decline",
      reason: `declined ${toolName}: not a tool the chat auto-allows`,
      callId: call.id,
      decision: { callId: call.id, toolName, allowedBy: "blocked" },
    };
  }
  const item: McpToolItem = {
    type: "mcp_tool",
    server: call.server,
    tool: call.tool,
    args: itemArgs(call.arguments),
  };
  return {
    action: "accept",
    callId: call.id,
    decision: {
      callId: call.id,
      toolName,
      allowedBy: isMutatingBuilderItem(item) ? "builder_auto" : "read_auto",
    },
    item,
  };
}
