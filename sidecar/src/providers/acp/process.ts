import { type ChildProcess, spawn } from "node:child_process";
import { agentEnvironment } from "../../agent/project-secrets.js";
import { ACP_AGENTS, type AcpAgentName } from "../../constants/acp-agents.js";
import {
  ACP_LOG_PREFIX,
  ACP_REQUEST_TIMEOUT_MESSAGE,
  ACP_TRANSPORT_CLOSED_MESSAGE,
} from "../../constants/acp.js";
import { CHILD_EXITED_MESSAGE } from "../../constants/child-process.js";
import {
  drainStderr,
  exitsWithin,
  hasExited,
  watchChild,
} from "../child-process.js";
import {
  createJsonRpcClient,
  type JsonRpcClient,
  type JsonRpcHandlers,
  type JsonRpcMessages,
} from "../json-rpc.js";
import {
  isWindowsHost,
  runStopSteps,
  type StopGraces,
  sweepProcessTree,
} from "../stop.js";
import type { AcpLaunch } from "./cli.js";

export interface AcpProcessOptions {
  agent: AcpAgentName;
  launch: AcpLaunch;
  hostProjectRoot: string;
  handlers: JsonRpcHandlers;
  /** How long each stop step waits for the agent to exit. */
  stopGraces?: StopGraces;
}

export interface AcpProcess {
  client: JsonRpcClient;
  pid: number | undefined;
  /** Stops the agent: resolves once the process has exited. Never rejects. */
  dispose: () => Promise<void>;
}

function messagesOf(agent: AcpAgentName): JsonRpcMessages {
  const { label } = ACP_AGENTS[agent];
  return {
    transportClosed: `${label} ${ACP_TRANSPORT_CLOSED_MESSAGE}`,
    requestTimeout: `${label} ${ACP_REQUEST_TIMEOUT_MESSAGE}`,
  };
}

function spawnChild(options: AcpProcessOptions): ChildProcess {
  const { launch } = options;
  return spawn(launch.command, launch.args, {
    cwd: options.hostProjectRoot,
    stdio: ["pipe", "pipe", "pipe"],
    detached: !isWindowsHost(),
    windowsHide: true,
    windowsVerbatimArguments: launch.windowsVerbatimArguments,
    env: {
      ...agentEnvironment(process.env, options.hostProjectRoot),
      ...launch.env,
    },
  });
}

/**
 * Starts the agent's ACP server in the project's root and wires its
 * lifecycle. The watchdog and the stderr drain are attached before anything
 * can fail, because a spawn failure is reported on the next tick.
 */
export function spawnAcpProcess(options: AcpProcessOptions): AcpProcess {
  const child = spawnChild(options);
  const watchdog = watchChild(
    child,
    { label: ACP_AGENTS[options.agent].label, logPrefix: ACP_LOG_PREFIX },
    drainStderr(child),
  );
  const { pid } = child;
  if (pid !== undefined) child.once("exit", () => sweepProcessTree(pid));
  if (child.stdin === null || child.stdout === null) {
    throw new Error(`${ACP_LOG_PREFIX} failed to open the agent's pipes`);
  }
  const client = createJsonRpcClient(
    child.stdin,
    child.stdout,
    options.handlers,
    messagesOf(options.agent),
  );
  watchdog.arm(client);
  let disposal: Promise<void> | null = null;
  async function stop(): Promise<void> {
    watchdog.markDisposed();
    client.abort(new Error(`${ACP_LOG_PREFIX} ${CHILD_EXITED_MESSAGE}`));
    if (pid === undefined || hasExited(child)) return;
    await runStopSteps(
      pid,
      (waitMs) => exitsWithin(child, waitMs),
      options.stopGraces,
    );
  }
  return {
    client,
    pid,
    dispose: () => {
      disposal ??= stop();
      return disposal;
    },
  };
}
