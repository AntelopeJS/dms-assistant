import { type ChildProcess, spawn } from "node:child_process";
import { agentEnvironment } from "../../agent/project-secrets.js";
import { ACP_AGENTS, type AcpAgentName } from "../../constants/acp-agents.js";
import {
  ACP_EXITED_MESSAGE,
  ACP_LOG_PREFIX,
  ACP_REQUEST_TIMEOUT_MESSAGE,
  ACP_SPAWN_FAILED_MESSAGE,
  ACP_STDERR_TAIL_BYTES,
  ACP_TRANSPORT_CLOSED_MESSAGE,
} from "../../constants/acp.js";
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
} from "../codex/stop.js";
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

function hasExited(child: ChildProcess): boolean {
  return child.exitCode !== null || child.signalCode !== null;
}

function exitsWithin(child: ChildProcess, waitMs: number): Promise<boolean> {
  if (hasExited(child)) return Promise.resolve(true);
  return new Promise((resolve) => {
    const onExit = (): void => {
      clearTimeout(timer);
      resolve(true);
    };
    const timer = setTimeout(() => {
      child.off("exit", onExit);
      resolve(false);
    }, waitMs);
    child.once("exit", onExit);
  });
}

/**
 * Drained whatever happens: an unread stderr pipe fills and blocks the child
 * itself. What it said is kept, bounded, because it is the only account of why
 * an agent that died on startup did so.
 */
function drainStderr(child: ChildProcess): () => string {
  let tail = "";
  child.stderr?.setEncoding("utf8");
  child.stderr?.on("data", (chunk: string) => {
    tail = `${tail}${chunk}`.slice(-ACP_STDERR_TAIL_BYTES);
  });
  return () => tail.trim();
}

interface Watchdog {
  /** Runs on the child's death, unless the session already disposed of it. */
  arm: (client: JsonRpcClient) => void;
  markDisposed: () => void;
}

/**
 * Turns the child's death into a failed request. `spawn` reports a missing or
 * unusable binary through an `error` event, which takes the whole sidecar
 * down when nothing listens, and an exit settles nothing at all, leaving a
 * request awaiting an answer no one will send.
 */
function watchChild(
  child: ChildProcess,
  agent: AcpAgentName,
  stderr: () => string,
): Watchdog {
  const { label } = ACP_AGENTS[agent];
  let pendingReason: Error | null = null;
  let isDisposed = false;
  let target: JsonRpcClient | null = null;

  function fail(message: string): void {
    if (isDisposed) return;
    const detail = stderr();
    const reason = new Error(detail === "" ? message : `${message}: ${detail}`);
    console.error(`${ACP_LOG_PREFIX} ${reason.message}`);
    if (target === null) {
      pendingReason = reason;
      return;
    }
    target.abort(reason);
  }

  child.on("error", (error) =>
    fail(`${label} ${ACP_SPAWN_FAILED_MESSAGE}: ${error.message}`),
  );
  child.on("exit", (code, signal) => {
    const cause = signal === null ? `code ${String(code)}` : `signal ${signal}`;
    fail(`${label} ${ACP_EXITED_MESSAGE} (${cause})`);
  });

  return {
    arm: (client) => {
      target = client;
      if (pendingReason !== null) client.abort(pendingReason);
    },
    markDisposed: () => {
      isDisposed = true;
    },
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
    env: agentEnvironment(process.env, options.hostProjectRoot),
  });
}

/**
 * Starts the agent's ACP server in the project's root and wires its
 * lifecycle. The watchdog and the stderr drain are attached before anything
 * can fail, because a spawn failure is reported on the next tick.
 */
export function spawnAcpProcess(options: AcpProcessOptions): AcpProcess {
  const child = spawnChild(options);
  const watchdog = watchChild(child, options.agent, drainStderr(child));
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
    client.abort(new Error(`${ACP_LOG_PREFIX} ${ACP_EXITED_MESSAGE}`));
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
