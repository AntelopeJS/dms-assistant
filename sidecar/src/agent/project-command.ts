import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { PLATFORM_WINDOWS } from "../constants/platform.js";

const execFileAsync = promisify(execFile);

/** Runs a command in a project root, the way the safety net's checks do. */
export type ExecFn = (
  command: string,
  args: readonly string[],
  options: { cwd: string; timeout: number; maxBuffer: number },
) => Promise<{ stdout: string | Buffer; stderr: string | Buffer }>;

const WINDOWS_SHELL = "cmd.exe";
const WINDOWS_SHELL_FLAGS = ["/d", "/s", "/c"] as const;

/**
 * Windows starts a package manager's `.cmd` shim only through `cmd.exe`, so
 * the command line goes through it there, quoted as `cmd.exe /s` reads it.
 * The commands and arguments are the sidecar's own constants.
 */
export const defaultExec: ExecFn = (command, args, options) =>
  process.platform === PLATFORM_WINDOWS
    ? execFileAsync(
        process.env.ComSpec ?? WINDOWS_SHELL,
        [...WINDOWS_SHELL_FLAGS, `"${[command, ...args].join(" ")}"`],
        { ...options, windowsVerbatimArguments: true },
      )
    : execFileAsync(command, args, options);

interface ExecFailure {
  stdout?: string | Buffer;
  stderr?: string | Buffer;
  code?: number | string | null;
}

/** What a failed command printed, and why it stopped. */
export interface FailedCommand {
  stdout: string;
  stderr: string;
  code: number | string | null | undefined;
}

function toText(value: string | Buffer | undefined): string {
  if (value === undefined) return "";
  return value.toString();
}

function isText(value: unknown): value is string | Buffer | undefined {
  return (
    value === undefined || typeof value === "string" || Buffer.isBuffer(value)
  );
}

function isExitCode(
  value: unknown,
): value is number | string | null | undefined {
  return (
    value === undefined ||
    value === null ||
    typeof value === "number" ||
    typeof value === "string"
  );
}

function isExecFailure(err: unknown): err is ExecFailure {
  return (
    typeof err === "object" &&
    err !== null &&
    (!("stdout" in err) || isText(err.stdout)) &&
    (!("stderr" in err) || isText(err.stderr)) &&
    (!("code" in err) || isExitCode(err.code))
  );
}

/** Reads the output of a command `ExecFn` rejected for. */
export function readFailedCommand(err: unknown): FailedCommand {
  const failure: ExecFailure = isExecFailure(err) ? err : {};
  return {
    stdout: toText(failure.stdout),
    stderr: toText(failure.stderr),
    code: failure.code,
  };
}
