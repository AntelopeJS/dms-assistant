import { EVENT_TYPES } from "../protocol/events.js";
import { sumTokenUsage, type TokenUsage } from "../state/types.js";
import type { SidecarServices } from "./services.js";

/**
 * Adds a model call's tokens to the running turn, or to the conversation when
 * no turn is open.
 */
export function addTurnUsage(
  services: SidecarServices,
  conversationId: string,
  usage: TokenUsage,
): void {
  const turn = services.turns.get(conversationId);
  if (turn !== undefined) {
    turn.usage = sumTokenUsage(turn.usage, usage);
    return;
  }
  services.conversationStore.recordTurnUsage(conversationId, usage, Date.now());
}

/**
 * Records what the turn cost on the conversation and tells its chats the new
 * total.
 */
export function recordUsage(
  services: SidecarServices,
  conversationId: string,
): void {
  const usage = services.turns.get(conversationId)?.usage;
  if (usage !== undefined && usage.totalTokens > 0) {
    services.conversationStore.recordTurnUsage(
      conversationId,
      usage,
      Date.now(),
    );
  }
  const conversation = services.conversationStore.get(conversationId);
  services.chatSocketRegistry.send(conversationId, {
    type: EVENT_TYPES.USAGE,
    conversationId,
    totalTokens: conversation?.tokenUsage?.totalTokens ?? 0,
    cacheReadTokens: conversation?.tokenUsage?.cacheReadTokens ?? 0,
    model: conversation?.model,
  });
}
