import {
  ANALYST_EXECUTE_ACTION_TOOL_NAME,
  DMS_ACTION_PREVIEW_META_KEY,
} from "../constants/analyst.js";
import { MCP_SERVER_KEY, MCP_TOOL_NAME_PREFIX } from "../constants/mcp.js";
import type {
  DmsElicitation,
  DmsElicitationAnswer,
} from "../mcp/dms-data-client.js";
import type { TurnAsker } from "../mcp/types.js";
import {
  ActionPreviewSchema,
  type ActionPreviewType,
} from "../protocol/action-preview.js";
import type { PermissionBus, PermissionRequest } from "./permission-bus.js";

const ActionPreviewMetaSchema = ActionPreviewSchema.omit({ type: true });

/** The action preview a `/dms/mcp` question carries; undefined when it carries none this sidecar can read. */
export function actionPreviewOf(
  request: DmsElicitation,
): Omit<ActionPreviewType, "type"> | undefined {
  return ActionPreviewMetaSchema.safeParse(
    request.meta?.[DMS_ACTION_PREVIEW_META_KEY],
  ).data;
}

const DECLINED: DmsElicitationAnswer = { action: "decline" };

/**
 * Answers the DMS's question about an action, asked while `execute_action`
 * runs, with the user's answer on the chat's approval card. The card always
 * asks, offers no rule, and only the user the action runs as can answer it.
 * A question that carries no preview this sidecar can read is declined
 * without a card: the user would be confirming something they cannot see.
 * With the call's `callId`, the user's answer is recorded as that call's
 * decision.
 */
export function createActionConfirmation(
  permissionBus: Pick<PermissionBus, "requestPermission">,
  conversationId: string,
): (
  request: DmsElicitation,
  asker: TurnAsker,
  callId?: string,
) => Promise<DmsElicitationAnswer> {
  return async (request, asker, callId) => {
    const preview = actionPreviewOf(request);
    if (preview === undefined) return DECLINED;
    const args = { proposalId: preview.proposalId };
    const asked: PermissionRequest = {
      conversationId,
      toolName: `${MCP_TOOL_NAME_PREFIX}${ANALYST_EXECUTE_ACTION_TOOL_NAME}`,
      args,
      item: {
        type: "mcp_tool",
        server: MCP_SERVER_KEY,
        tool: ANALYST_EXECUTE_ACTION_TOOL_NAME,
        args,
      },
      action: preview,
      answerableBy: asker.userId,
    };
    if (callId !== undefined) asked.callId = callId;
    const outcome = await permissionBus.requestPermission(asked);
    if (outcome.isAllowed) {
      return outcome.confirmText === undefined
        ? { action: "accept" }
        : { action: "accept", content: { confirmText: outcome.confirmText } };
    }
    return outcome.allowedBy === "expired" ? { action: "cancel" } : DECLINED;
  };
}
