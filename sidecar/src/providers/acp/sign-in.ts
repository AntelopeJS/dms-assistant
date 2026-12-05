import { z } from "zod";
import type { AcpAgentName } from "../../constants/acp-agents.js";
import { ACP_AUTH_REQUIRED_CODE } from "../../constants/acp.js";
import { JsonRpcError } from "../json-rpc.js";

/**
 * Whether an agent's CLI has a sign-in: `unchecked` until the agent has been
 * started or checked since the sidecar started, because the sign-in is the
 * CLI's own and only the agent can say whether it holds one.
 */
export type AcpSignIn = "unchecked" | "signed-in" | "signed-out";

const recorded = new Map<AcpAgentName, Exclude<AcpSignIn, "unchecked">>();

export function acpSignInOf(agent: AcpAgentName): AcpSignIn {
  return recorded.get(agent) ?? "unchecked";
}

export function recordAcpSignIn(
  agent: AcpAgentName,
  state: Exclude<AcpSignIn, "unchecked">,
): void {
  recorded.set(agent, state);
}

/** Forgets every recorded sign-in, as a restarted sidecar does. */
export function forgetAcpSignIns(): void {
  recorded.clear();
}

const AuthRequiredSchema = z
  .instanceof(JsonRpcError)
  .refine((error) => error.code === ACP_AUTH_REQUIRED_CODE);

/** Whether the failure is the agent's answer that it has no sign-in. */
export function isAuthRequired(error: unknown): boolean {
  return AuthRequiredSchema.safeParse(error).success;
}
