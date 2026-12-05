import type { ToolArgs } from "./edit-targets.js";
import { firstPartyTool } from "./item-kinds.js";
import type { McpToolItem } from "./tool-items.js";

/** Announced calls kept per conversation; older ones are long settled. */
const MAX_ANNOUNCED_CALLS = 100;

interface AnnouncedCall {
  callId: string;
  tool: string;
  argsKey: string;
}

/**
 * Pairs an MCP tool handler with the provider's id for the call. No MCP
 * transport hands the handler that id, so the provider announces each call as
 * it sees it (Claude's `canUseTool`, Codex's `item/started`) and the handler
 * claims it by the tool's own name and arguments. Only the chat's and the
 * DMS's tools are kept: no handler of this sidecar serves another server's.
 */
export interface CallLedger {
  announce(conversationId: string, callId: string, item: McpToolItem): void;
  claim(
    conversationId: string,
    tool: string,
    args: ToolArgs,
  ): string | undefined;
  forget(conversationId: string): void;
}

function argsKey(args: ToolArgs): string {
  try {
    return JSON.stringify(args);
  } catch {
    return "";
  }
}

export function createCallLedger(): CallLedger {
  const byConversation = new Map<string, AnnouncedCall[]>();
  return {
    announce(conversationId, callId, item) {
      const tool = firstPartyTool(item);
      if (tool === undefined) return;
      const calls = byConversation.get(conversationId) ?? [];
      if (calls.some((call) => call.callId === callId)) return;
      calls.push({ callId, tool, argsKey: argsKey(item.args) });
      byConversation.set(conversationId, calls.slice(-MAX_ANNOUNCED_CALLS));
    },
    claim(conversationId, tool, args) {
      const calls = byConversation.get(conversationId) ?? [];
      const key = argsKey(args);
      const exact = calls.findIndex(
        (c) => c.tool === tool && c.argsKey === key,
      );
      const index =
        exact >= 0 ? exact : calls.findIndex((c) => c.tool === tool);
      if (index < 0) return undefined;
      const [claimed] = calls.splice(index, 1);
      return claimed?.callId;
    },
    forget(conversationId) {
      byConversation.delete(conversationId);
    },
  };
}
