import type { Actor } from "./access.js";
import type { MemberCredential } from "./member-credential.js";
import type { ConnectionContext, SidecarServices } from "./services.js";

/** What of the live sidecar the renewal reads and writes. */
export interface TurnCredentialServices {
  connections: ReadonlySet<Pick<ConnectionContext, "actor" | "credential">>;
  turnActors: ReadonlyMap<string, Actor>;
  turnCredentials: SidecarServices["turnCredentials"];
  turns: Pick<SidecarServices["turns"], "isRunning">;
}

/** Whether `next` holds what a turn on `closed` was given: a member token, and an AI credential when it had one. */
function canReplace(closed: MemberCredential, next: MemberCredential): boolean {
  return (
    next.token !== undefined &&
    (closed.aiCredential === undefined || next.aiCredential !== undefined)
  );
}

/** The credential of the newest open socket of the same user in the same tenant that can replace `closed`. */
function replacementOf(
  { connections }: TurnCredentialServices,
  asker: Actor | undefined,
  closed: MemberCredential,
): MemberCredential | undefined {
  if (asker === undefined) return undefined;
  return [...connections]
    .reverse()
    .find(
      ({ actor, credential }) =>
        actor?.userId === asker.userId &&
        actor.tenantId === asker.tenantId &&
        canReplace(closed, credential),
    )?.credential;
}

/**
 * Moves every conversation whose asking socket closed, which revoked its
 * member tokens, to the credential of another socket the same user has open in
 * the same tenant: after a page reload, the new page's. A running turn that
 * could act asks for tokens that write again. Called when a socket closes and when one
 * receives its credential, because a reload does the two in either order.
 */
export function renewTurnCredentials(services: TurnCredentialServices): void {
  const open = new Set(
    [...services.connections].map(({ credential }) => credential),
  );
  for (const [conversationId, closed] of services.turnCredentials) {
    if (open.has(closed)) continue;
    const asker = services.turnActors.get(conversationId);
    const next = replacementOf(services, asker, closed);
    if (next === undefined) continue;
    services.turnCredentials.set(conversationId, next);
    const mustAct = closed.scope === "read-write" && next.scope === "read";
    if (mustAct && services.turns.isRunning(conversationId)) {
      void next.request("read-write");
    }
  }
}
