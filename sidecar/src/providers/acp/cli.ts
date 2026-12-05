import { accessSync, constants, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ACP_AGENTS, type AcpAgentName } from "../../constants/acp-agents.js";
import {
  MOCK_ACP_BINARY_RELATIVE,
  MOCK_ACP_FLAG_ENABLED,
  MOCK_ACP_FLAG_ENV,
  MOCK_ACP_LIST_SEPARATOR,
  MOCK_ACP_MISSING_ENV,
} from "../../constants/acp.js";

/** How a process for an agent is started: the program and what it is given. */
export interface AcpLaunch {
  command: string;
  args: string[];
  /** Set for a Windows script run through `cmd.exe`, whose command line is built here and quoted for it. */
  windowsVerbatimArguments?: boolean;
  /** Set in the agent's environment, over the sidecar's own. */
  env?: Readonly<Record<string, string>>;
}

/** What a lookup of an agent's CLI reads of the machine, replaceable so a test needs no real one. */
export interface CliLookup {
  hostProjectRoot: string;
  platform: NodeJS.Platform;
  env: NodeJS.ProcessEnv;
  isFile: (file: string) => boolean;
}

const WINDOWS_PLATFORM: NodeJS.Platform = "win32";
const WINDOWS_EXECUTABLE_SUFFIXES = [".exe", ".cmd", ".bat"] as const;
const WINDOWS_SCRIPT_SUFFIXES: readonly string[] = [".cmd", ".bat"];
const PROJECT_BIN_SEGMENTS = ["node_modules", ".bin"] as const;
const WINDOWS_SHELL = "cmd.exe";
const WINDOWS_SHELL_FLAGS = ["/d", "/s", "/c"] as const;
const WINDOWS_PATH_ENV = "Path";
const POSIX_PATH_ENV = "PATH";

/** Whether the path is a file the current user may run; a Windows file needs no permission bit. */
export function isRunnableFile(file: string): boolean {
  try {
    if (!statSync(file).isFile()) return false;
    if (process.platform === WINDOWS_PLATFORM) return true;
    accessSync(file, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/** The machine this process runs on. */
export function currentLookup(hostProjectRoot: string): CliLookup {
  return {
    hostProjectRoot,
    platform: process.platform,
    env: process.env,
    isFile: isRunnableFile,
  };
}

function pathDirectories(lookup: CliLookup): string[] {
  const key =
    lookup.platform === WINDOWS_PLATFORM ? WINDOWS_PATH_ENV : POSIX_PATH_ENV;
  const delimiter = lookup.platform === WINDOWS_PLATFORM ? ";" : ":";
  const value = lookup.env[key] ?? lookup.env[key.toUpperCase()] ?? "";
  return value.split(delimiter).filter((entry) => entry !== "");
}

/** The directories an agent's CLI is looked for in, the project's own first. */
function searchDirectories(lookup: CliLookup): string[] {
  return [
    path.join(lookup.hostProjectRoot, ...PROJECT_BIN_SEGMENTS),
    ...pathDirectories(lookup),
  ];
}

function fileNames(command: string, platform: NodeJS.Platform): string[] {
  if (platform !== WINDOWS_PLATFORM) return [command];
  return WINDOWS_EXECUTABLE_SUFFIXES.map((suffix) => `${command}${suffix}`);
}

/** The first file of that command in the directories, or undefined when there is none. */
function findCli(command: string, lookup: CliLookup): string | undefined {
  for (const directory of searchDirectories(lookup)) {
    for (const name of fileNames(command, lookup.platform)) {
      const candidate = path.join(directory, name);
      if (lookup.isFile(candidate)) return candidate;
    }
  }
  return undefined;
}

function isWindowsScript(file: string, platform: NodeJS.Platform): boolean {
  return (
    platform === WINDOWS_PLATFORM &&
    WINDOWS_SCRIPT_SUFFIXES.includes(path.extname(file).toLowerCase())
  );
}

/**
 * A `.cmd` shim cannot be started directly: Node refuses it, so it runs
 * through `cmd.exe`, with the command line quoted as `cmd.exe /s` reads it.
 */
function windowsScriptLaunch(
  file: string,
  args: readonly string[],
  env: NodeJS.ProcessEnv,
): AcpLaunch {
  const line = [`"${file}"`, ...args].join(" ");
  return {
    command: env.ComSpec ?? WINDOWS_SHELL,
    args: [...WINDOWS_SHELL_FLAGS, `"${line}"`],
    windowsVerbatimArguments: true,
  };
}

function launchOf(
  file: string,
  args: readonly string[],
  lookup: CliLookup,
): AcpLaunch {
  if (isWindowsScript(file, lookup.platform)) {
    return windowsScriptLaunch(file, args, lookup.env);
  }
  return { command: file, args: [...args] };
}

/** The launch with the environment the agent's table entry sets, when it sets one. */
function withAgentEnv(agent: AcpAgentName, launch: AcpLaunch): AcpLaunch {
  const { env } = ACP_AGENTS[agent];
  return env === undefined ? launch : { ...launch, env };
}

function isMockAgentMissing(agent: AcpAgentName, env: NodeJS.ProcessEnv) {
  return (env[MOCK_ACP_MISSING_ENV] ?? "")
    .split(MOCK_ACP_LIST_SEPARATOR)
    .includes(agent);
}

/**
 * Every agent resolves to the stub that replays its transcript, run on the
 * current node: the stub is a script, and Windows starts no shebang.
 */
function mockLaunch(agent: AcpAgentName): AcpLaunch {
  return {
    command: process.execPath,
    args: [
      fileURLToPath(new URL(MOCK_ACP_BINARY_RELATIVE, import.meta.url)),
      agent,
    ],
  };
}

/**
 * How to start an agent's ACP server, or undefined when its CLI is not
 * installed: looked up in the project's `node_modules/.bin`, then on the
 * `PATH`. With `MOCK_ACP=1` every agent resolves to the stub instead, but for
 * the ones the environment counts as not installed. Resolved on every call:
 * an install made while the sidecar runs counts at the next check.
 */
export function resolveAcpLaunch(
  agent: AcpAgentName,
  lookup: CliLookup,
): AcpLaunch | undefined {
  if (lookup.env[MOCK_ACP_FLAG_ENV] === MOCK_ACP_FLAG_ENABLED) {
    return isMockAgentMissing(agent, lookup.env)
      ? undefined
      : withAgentEnv(agent, mockLaunch(agent));
  }
  const { command, args } = ACP_AGENTS[agent];
  const file = findCli(command, lookup);
  return file === undefined
    ? undefined
    : withAgentEnv(agent, launchOf(file, args, lookup));
}
