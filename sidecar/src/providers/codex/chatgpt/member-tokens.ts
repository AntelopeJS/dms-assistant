import type { MemberAiCredential } from "../../../protocol/messages.js";
import { randomUrlSafe } from "./oauth.js";

type MemberCodexCredential = Extract<MemberAiCredential, { provider: "codex" }>;

interface Held {
  id: string;
  credential: MemberCodexCredential;
}

/**
 * The ChatGPT access tokens of the members whose conversations run on Codex,
 * one per conversation, read by that conversation's app-server through the
 * sidecar's token route. Each conversation reads under an id of its own that
 * the route answers with that token alone, so an app-server reaches no other
 * member's token and, by this registry, never the machine's account.
 */
export interface MemberCodexTokens {
  /** Keeps the member's latest token for the conversation; the id it is read under is stable. */
  set(conversationId: string, credential: MemberCodexCredential): void;
  /** The id the conversation's app-server reads its token under, once `set` ran. */
  idOf(conversationId: string): string | undefined;
  /** The token held under the id, or undefined for an id nobody was given. */
  read(id: string): MemberCodexCredential | undefined;
  forget(conversationId: string): void;
}

export function createMemberCodexTokens(): MemberCodexTokens {
  const byConversation = new Map<string, Held>();
  const byId = new Map<string, Held>();
  return {
    set(conversationId, credential) {
      const held = byConversation.get(conversationId);
      if (held !== undefined) {
        held.credential = credential;
        return;
      }
      const created: Held = { id: randomUrlSafe(), credential };
      byConversation.set(conversationId, created);
      byId.set(created.id, created);
    },
    idOf: (conversationId) => byConversation.get(conversationId)?.id,
    read: (id) => byId.get(id)?.credential,
    forget(conversationId) {
      const held = byConversation.get(conversationId);
      if (held === undefined) return;
      byConversation.delete(conversationId);
      byId.delete(held.id);
    },
  };
}

/** The sidecar's registry: its token route and its Codex sessions share it. */
export const memberCodexTokens = createMemberCodexTokens();
