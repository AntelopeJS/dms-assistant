import { randomUUID } from "node:crypto";
import {
  actionPreviewOf,
  createActionConfirmation,
} from "../agent/action-confirmation.js";
import { ANALYST_LIST_ACTIONS_TOOL_NAME } from "../constants/analyst.js";
import type { PermissionBus } from "../agent/permission-bus.js";
import type { DmsDataClient } from "../mcp/dms-data-client.js";
import {
  createDataToolMirror,
  type DataToolMirror,
} from "../mcp/tools/data-mirror.js";
import type { TurnAsker } from "../mcp/types.js";
import { type AnyServerEventType, EVENT_TYPES } from "../protocol/events.js";
import type { JsonValue } from "../protocol/json.js";

/** Each conversation's mirror of the DMS's member tools, kept as long as its MCP servers. */
export interface DataToolMirrors {
  of(conversationId: string): DataToolMirror;
  forget(conversationId: string): void;
  /**
   * Whether `/dms/mcp` serves the token's user its action tools, read on an
   * MCP session of its own; undefined when the DMS cannot be asked.
   */
  canAct(token: string): Promise<boolean | undefined>;
}

const ACTIONS_PROBE_SESSION_PREFIX = "actions-probe-";

export interface DataToolMirrorsDeps {
  client: DmsDataClient;
  permissionBus: () => Pick<PermissionBus, "requestPermission">;
  askerOf: (conversationId: string) => TurnAsker | undefined;
  /** Sends the conversation's chat an event: which page's table a dashboard action the user confirmed changed. */
  notify?: (conversationId: string, event: AnyServerEventType) => void;
  claimCallId?: (
    conversationId: string,
    toolName: string,
    args: Record<string, JsonValue | undefined>,
  ) => string | undefined;
  /** Stores and shows the user a value the DMS addressed to them alone, which the model never receives. */
  deliverToUser?: (
    conversationId: string,
    text: string,
    callId: string | undefined,
  ) => void;
}

export function createDataToolMirrors(
  deps: DataToolMirrorsDeps,
): DataToolMirrors {
  const byConversation = new Map<string, DataToolMirror>();
  return {
    of(conversationId) {
      const existing = byConversation.get(conversationId);
      if (existing !== undefined) return existing;
      const confirm = (
        ...args: Parameters<ReturnType<typeof createActionConfirmation>>
      ) =>
        createActionConfirmation(deps.permissionBus(), conversationId)(...args);
      const mirror = createDataToolMirror({
        client: deps.client,
        conversationId,
        currentAsker: () => deps.askerOf(conversationId),
        answerElicitation: confirm,
        onConfirmedCall: (request) => {
          const preview = actionPreviewOf(request);
          if (preview === undefined) return;
          deps.notify?.(conversationId, {
            type: EVENT_TYPES.DASHBOARD_DATA_CHANGED,
            conversationId,
            page: preview.page.path,
            table: preview.table.location,
          });
        },
        claimCallId: (toolName, args) =>
          deps.claimCallId?.(conversationId, toolName, args),
        deliverToUser: (text, callId) =>
          deps.deliverToUser?.(conversationId, text, callId),
      });
      byConversation.set(conversationId, mirror);
      return mirror;
    },
    forget(conversationId) {
      byConversation.delete(conversationId);
      deps.client.forget(conversationId);
    },
    async canAct(token) {
      const sessionId = `${ACTIONS_PROBE_SESSION_PREFIX}${randomUUID()}`;
      const tools = await deps.client.listTools({ token, sessionId });
      deps.client.forget(sessionId);
      return tools?.some(
        (tool) => tool.name === ANALYST_LIST_ACTIONS_TOOL_NAME,
      );
    },
  };
}
