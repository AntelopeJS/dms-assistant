import { ACP_AGENTS, type AcpAgentName } from "../../constants/acp-agents.js";
import {
  ACP_COMMAND_TOKEN,
  ACP_LABEL_TOKEN,
  ACP_PACKAGE_TOKEN,
  ACP_UNAVAILABLE_REASONS,
} from "../../constants/providers.js";
import {
  AVAILABLE,
  type AvailabilityContext,
  type ProviderAvailability,
  unavailable,
} from "../types.js";
import { currentLookup, resolveAcpLaunch } from "./cli.js";
import { acpSignInOf } from "./sign-in.js";

/** What the person is told when the agent's CLI is not installed. */
export function cliMissingReason(agent: AcpAgentName): string {
  const { label, npmPackage } = ACP_AGENTS[agent];
  return ACP_UNAVAILABLE_REASONS.CLI_MISSING.replace(
    ACP_PACKAGE_TOKEN,
    npmPackage,
  ).replace(ACP_LABEL_TOKEN, label);
}

/** What the person is told when the agent has no sign-in. */
export function notSignedInReason(agent: AcpAgentName): string {
  const { label, signInCommand } = ACP_AGENTS[agent];
  return ACP_UNAVAILABLE_REASONS.NOT_SIGNED_IN.replace(
    ACP_COMMAND_TOKEN,
    signInCommand,
  ).replace(ACP_LABEL_TOKEN, label);
}

/**
 * Whether the agent can be driven: its CLI is installed, and the last time it
 * was started or checked it did not answer that it has no sign-in. An agent
 * nobody has started is offered, so a person who signed in once is not asked
 * to prove it on every start.
 */
export function checkAcpAvailability(
  agent: AcpAgentName,
  context: AvailabilityContext,
): ProviderAvailability {
  const launch = resolveAcpLaunch(
    agent,
    currentLookup(context.hostProjectRoot),
  );
  if (launch === undefined) {
    return unavailable(cliMissingReason(agent), "acp_cli_missing");
  }
  if (acpSignInOf(agent) === "signed-out") {
    return unavailable(notSignedInReason(agent), "acp_not_signed_in");
  }
  return AVAILABLE;
}
