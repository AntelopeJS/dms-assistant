import {
  MEMBER_CREDENTIAL_MISSING_MESSAGE,
  type TurnErrorCode,
} from "../constants/analyst.js";
import type { MemberAiCredential } from "../protocol/messages.js";
import type { ProviderName } from "../state/types.js";
import type { SidecarServices } from "./services.js";

/**
 * A turn the sidecar refused to start, with the code the chat words the
 * refusal by. No agent has started when one is thrown.
 */
export class TurnRefusedError extends Error {
  constructor(
    readonly code: TurnErrorCode,
    message: string,
  ) {
    super(message);
  }
}

/** Whether turns run on the signed-in member's own subscription. */
export function isMemberMode(
  services: Pick<SidecarServices, "profile">,
): boolean {
  return services.profile?.subscription === "member";
}

/**
 * The credential the conversation's turn runs on: the member's own, in member
 * mode and only there, and none when they linked none. Outside member mode
 * the machine's credential runs the turn, so a credential the backend sent is
 * never read.
 */
export function memberCredentialOf(
  services: Pick<SidecarServices, "profile" | "turnCredentials">,
  conversationId: string,
): MemberAiCredential | undefined {
  if (!isMemberMode(services)) return undefined;
  return (
    services.turnCredentials.get(conversationId)?.aiCredential ?? undefined
  );
}

/**
 * The provider that runs the conversation's next turn: the member's linked
 * one in member mode (a member without one has no turn to run), otherwise the
 * setting's.
 */
export function turnProvider(
  services: Pick<
    SidecarServices,
    "profile" | "turnCredentials" | "settingsStore"
  >,
  conversationId: string,
): ProviderName {
  return (
    memberCredentialOf(services, conversationId)?.provider ??
    services.settingsStore.get().provider
  );
}

/**
 * Refuses a member-mode turn whose member linked no subscription, so it never
 * falls back to the machine's credential.
 *
 * @throws TurnRefusedError with code `member_credential_missing`
 */
export function assertMemberCredential(
  services: Pick<SidecarServices, "profile" | "turnCredentials">,
  conversationId: string,
): void {
  if (!isMemberMode(services)) return;
  if (memberCredentialOf(services, conversationId) !== undefined) return;
  throw new TurnRefusedError(
    "member_credential_missing",
    MEMBER_CREDENTIAL_MISSING_MESSAGE,
  );
}
