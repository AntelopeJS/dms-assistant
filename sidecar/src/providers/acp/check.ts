import { ACP_AGENTS, type AcpAgentName } from "../../constants/acp-agents.js";
import {
  ACP_CHECK_FAILED_MESSAGE,
  ACP_LOG_PREFIX,
} from "../../constants/acp.js";
import type { AvailabilityContext } from "../types.js";
import { currentLookup, resolveAcpLaunch } from "./cli.js";
import { applyLocalSkillsSwitch } from "./local-skills.js";
import { type AcpProcess, spawnAcpProcess } from "./process.js";
import {
  closeAgentSession,
  initializeAgent,
  openAgentSession,
} from "./session.js";
import { isAuthRequired, recordAcpSignIn } from "./sign-in.js";

const NO_SERVER_REQUEST_MESSAGE = "a sign-in check takes no request";

/** What a sign-in check starts the agent with: as a session does, so it sees the sign-in a session sees. */
export interface AcpCheckContext extends AvailabilityContext {
  /** The Machine-local skills setting. */
  allowLocalSkills: boolean;
}

/**
 * Starts the agent and asks it for a session, which is how an agent says
 * whether it has a sign-in: no MCP server is passed, and no prompt is sent.
 * The answer is recorded: signed in when the agent opens the session, signed
 * out when it answers that it has no sign-in. Any other failure, an agent that
 * does not start included, is logged and records nothing. Closes the session
 * when the agent declares it can, and always stops the process.
 */
export async function checkAcpAgent(
  agent: AcpAgentName,
  context: AcpCheckContext,
): Promise<void> {
  const resolved = resolveAcpLaunch(
    agent,
    currentLookup(context.hostProjectRoot),
  );
  if (resolved === undefined) return;
  const { label } = ACP_AGENTS[agent];
  let agentProcess: AcpProcess | undefined;
  try {
    const launch = await applyLocalSkillsSwitch(agent, resolved, context);
    agentProcess = spawnAcpProcess({
      agent,
      launch,
      hostProjectRoot: context.hostProjectRoot,
      handlers: {
        onNotification: () => {},
        onServerRequest: () =>
          Promise.reject(new Error(NO_SERVER_REQUEST_MESSAGE)),
      },
    });
    const capabilities = await initializeAgent(agentProcess.client, label);
    const opened = await openAgentSession(agentProcess.client, capabilities, {
      label,
      cwd: context.hostProjectRoot,
      mcpServers: [],
    });
    recordAcpSignIn(agent, "signed-in");
    if (capabilities.close) {
      await closeAgentSession(agentProcess.client, opened.sessionId);
    }
  } catch (error) {
    if (isAuthRequired(error)) {
      recordAcpSignIn(agent, "signed-out");
      return;
    }
    const reason = error instanceof Error ? error.message : String(error);
    console.warn(
      `${ACP_LOG_PREFIX} ${label} ${ACP_CHECK_FAILED_MESSAGE} ${reason}`,
    );
  } finally {
    await agentProcess?.dispose();
  }
}
