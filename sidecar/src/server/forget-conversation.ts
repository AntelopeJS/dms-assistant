import type { SidecarServices } from "./services.js";

/**
 * Deletes the conversation and everything kept for it. Resolves once its
 * agent session is closed and what the providers keep on disk for it is gone.
 */
export function forgetConversation(
  ctx: SidecarServices,
  conversationId: string,
): Promise<void> {
  const saved = ctx.conversationStore.get(conversationId)?.savedSession;
  ctx.conversationStore.delete(conversationId);
  ctx.turns.stopAutoFix(conversationId);
  ctx.permissionBus.forgetConversation(conversationId);
  ctx.questionBus.cancelConversation(conversationId);
  ctx.editTracker.clear(conversationId);
  ctx.conversationModes.forget(conversationId);
  ctx.callAudit.forget(conversationId);
  ctx.callLedger.forget(conversationId);
  ctx.askers.delete(conversationId);
  ctx.turnActors.delete(conversationId);
  ctx.turnCredentials.delete(conversationId);
  const disposed = ctx.runner
    .disposeSession(conversationId)
    .then(() => ctx.discardSessions(conversationId, saved));
  ctx.forgetMcpServers(conversationId);
  ctx.liveTurns.end(conversationId);
  ctx.pendingQueue.clear(conversationId);
  return disposed;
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
