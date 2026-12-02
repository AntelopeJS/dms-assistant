import { createActionConfirmation } from "../agent/action-confirmation.js";
import type { PermissionBus } from "../agent/permission-bus.js";
import type { DmsDataClient } from "../mcp/dms-data-client.js";
import {
  createDataToolMirror,
  type DataToolMirror,
} from "../mcp/tools/data-mirror.js";
import type { TurnAsker } from "../mcp/types.js";
import type { JsonValue } from "../protocol/json.js";

/** Each conversation's mirror of the DMS's member tools, kept as long as its MCP servers. */
export interface DataToolMirrors {
  of(conversationId: string): DataToolMirror;
  forget(conversationId: string): void;
}

export interface DataToolMirrorsDeps {
  client: DmsDataClient;
  permissionBus: () => Pick<PermissionBus, "requestPermission">;
  askerOf: (conversationId: string) => TurnAsker | undefined;
  claimCallId?: (
    conversationId: string,
    toolName: string,
    args: Record<string, JsonValue | undefined>,
  ) => string | undefined;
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
        claimCallId: (toolName, args) =>
          deps.claimCallId?.(conversationId, toolName, args),
      });
      byConversation.set(conversationId, mirror);
      return mirror;
    },
    forget(conversationId) {
      byConversation.delete(conversationId);
      deps.client.forget(conversationId);
    },
  };
}
