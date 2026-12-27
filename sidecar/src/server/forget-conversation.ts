import type { SavedSession } from "../state/types.js";
import type { SidecarServices } from "./services.js";

/**
 * Closes the conversation's agent session, then the one a turn was still
 * opening: no session takes that turn, so it ends as soon as its session is
 * open. What the providers keep on disk goes last, once nothing writes it.
 */
async function closeSessions(
  ctx: SidecarServices,
  conversationId: string,
  saved: SavedSession | undefined,
): Promise<void> {
  await ctx.runner.disposeSession(conversationId);
  if (ctx.turns.isRunning(conversationId)) {
    await ctx.pendingQueue.whenDrained(conversationId);
    await ctx.runner.disposeSession(conversationId);
  }
  await ctx.discardSessions(conversationId, saved);
}

/**
 * Deletes the conversation and everything kept for it, and stops its turn,
 * one whose agent session is still opening included. Resolves once its agent
 * sessions are closed and what the providers keep on disk for it is gone.
 */
export function forgetConversation(
  ctx: SidecarServices,
  conversationId: string,
): Promise<void> {
  const saved = ctx.conversationStore.get(conversationId)?.savedSession;
  ctx.conversationStore.delete(conversationId);
  ctx.turns.stopAutoFix(conversationId);
  const turn = ctx.turns.get(conversationId);
  if (turn !== undefined) turn.isStopped = true;
  ctx.permissionBus.forgetConversation(conversationId);
  ctx.questionBus.cancelConversation(conversationId);
  ctx.editTracker.clear(conversationId);
  ctx.conversationModes.forget(conversationId);
  ctx.callAudit.forget(conversationId);
  ctx.callLedger.forget(conversationId);
  ctx.turnActors.delete(conversationId);
  ctx.turnCredentials.delete(conversationId);
  const closed = closeSessions(ctx, conversationId, saved);
  ctx.forgetMcpServers(conversationId);
  ctx.liveTurns.end(conversationId);
  ctx.pendingQueue.clear(conversationId);
  return closed;
}

/**
 * Deletes every conversation `ownerId` owns, as `forgetConversation` does each
 * one, and resolves with their ids once all of them are gone.
 */
export async function forgetOwnerConversations(
  ctx: SidecarServices,
  ownerId: string,
): Promise<string[]> {
  const ids = ctx.conversationStore.ownedBy(ownerId);
  await Promise.all(ids.map((id) => forgetConversation(ctx, id)));
  return ids;
}
