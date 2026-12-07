import type { ChildProcess } from "node:child_process";
import {
  CHILD_EXITED_MESSAGE,
  CHILD_SPAWN_FAILED_MESSAGE,
  CHILD_STDERR_TAIL_BYTES,
} from "../constants/child-process.js";
import type { JsonRpcClient } from "./json-rpc.js";

/** How a provider names its child process in what it says and logs of it. */
export interface ChildNames {
  /** What the child is called in a failure, such as `codex app-server`. */
  label: string;
  /** What the log line of a failure starts with. */
  logPrefix: string;
}

export function hasExited(child: ChildProcess): boolean {
  return child.exitCode !== null || child.signalCode !== null;
}

export function exitsWithin(
  child: ChildProcess,
  waitMs: number,
): Promise<boolean> {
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
 * a binary that died on startup did so.
 */
export function drainStderr(child: ChildProcess): () => string {
  let tail = "";
  child.stderr?.setEncoding("utf8");
  child.stderr?.on("data", (chunk: string) => {
    tail = `${tail}${chunk}`.slice(-CHILD_STDERR_TAIL_BYTES);
  });
  return () => tail.trim();
}

export interface Watchdog {
  /** Runs on the child's death, unless the session already disposed of it. */
  arm: (client: JsonRpcClient) => void;
  markDisposed: () => void;
}

/**
 * Turns the child's death into a failed request. `spawn` reports a missing or
 * unusable binary through an `error` event, which takes the whole sidecar down
 * when nothing listens, and an exit settles nothing at all, leaving a request
 * awaiting an answer no one will send.
 */
export function watchChild(
  child: ChildProcess,
  names: ChildNames,
  stderr: () => string,
): Watchdog {
  let pendingReason: Error | null = null;
  let isDisposed = false;
  let target: JsonRpcClient | null = null;

  function fail(message: string): void {
    if (isDisposed) return;
    const detail = stderr();
    const reason = new Error(detail === "" ? message : `${message}: ${detail}`);
    console.error(`${names.logPrefix} ${reason.message}`);
    if (target === null) {
      pendingReason = reason;
      return;
    }
    target.abort(reason);
  }

  child.on("error", (error) =>
    fail(`${names.label} ${CHILD_SPAWN_FAILED_MESSAGE}: ${error.message}`),
  );
  child.on("exit", (code, signal) => {
    const cause = signal === null ? `code ${String(code)}` : `signal ${signal}`;
    fail(`${names.label} ${CHILD_EXITED_MESSAGE} (${cause})`);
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
