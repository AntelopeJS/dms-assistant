import { isAcpAgentName } from "../constants/acp-agents.js";
import { acpSignInOf } from "../providers/acp/sign-in.js";
import { readClaudeLogin } from "../providers/claude/login.js";
import { readAccountStatus } from "../providers/codex/chatgpt/credentials.js";
import { isProviderAvailable } from "../providers/registry.js";
import type { ProductionProfile } from "../state/production-profile.js";
import type { ProviderName } from "../state/types.js";

/**
 * Whose credential runs the assistant, as `/status` reports it: `machine` in
 * development, otherwise the production profile's subscription.
 */
export type AccessSubscription = "member" | "server" | "machine";

/** What `/status` tells the backend of how the assistant is reached. */
export interface AccessStatus {
  production: boolean;
  subscription: AccessSubscription;
  /**
   * Whether the assistant can run at all. Only the server subscription can
   * not: its configured provider needs an installed backend and a credential
   * of this machine. A member's own credential, and the machine's in
   * development, are the backend's to report per user.
   */
  configured: boolean;
}

/**
 * Whether this machine holds a credential for the provider. An ACP agent keeps
 * its own sign-in, which nothing but the agent can say it holds, so one nobody
 * has checked counts as held.
 */
function hasMachineCredential(provider: ProviderName): boolean {
  if (isAcpAgentName(provider)) return acpSignInOf(provider) !== "signed-out";
  if (provider === "claude") return readClaudeLogin().status === "signed-in";
  return readAccountStatus().isSignedIn;
}

export function accessStatusOf(
  profile: ProductionProfile | undefined,
  hostProjectRoot: string,
): AccessStatus {
  if (profile === undefined) {
    return { production: false, subscription: "machine", configured: true };
  }
  if (profile.subscription === "member") {
    return { production: true, subscription: "member", configured: true };
  }
  const { provider } = profile;
  return {
    production: true,
    subscription: "server",
    configured:
      isProviderAvailable(provider, { hostProjectRoot }) &&
      hasMachineCredential(provider),
  };
}
