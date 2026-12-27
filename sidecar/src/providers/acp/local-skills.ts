import { createHash } from "node:crypto";
import os from "node:os";
import path from "node:path";
import {
  ACP_AGENTS,
  type AcpAgentName,
  type AcpLocalSkillsSwitch,
  type AcpSettingsObject,
} from "../../constants/acp-agents.js";
import {
  ACP_HOME_HASH_LENGTH,
  ACP_HOMES_DIR_NAME,
  ACP_LOG_PREFIX,
} from "../../constants/acp.js";
import { machineConfigDir } from "../../state/machine-config-dir.js";
import type { AcpLaunch } from "./cli.js";
import { buildLinkedFolder } from "./linked-folder.js";
import { mergeSwitch, parseSettingsFile } from "./settings-file.js";

/** What a launch's skills depend on: the owner's setting, the project and the machine. */
export interface LocalSkillsContext {
  /** The Machine-local skills setting. */
  allowLocalSkills: boolean;
  hostProjectRoot: string;
  /** The owner's environment; the sidecar's own by default. */
  env?: NodeJS.ProcessEnv;
  /** The owner's home folder; the user's by default. */
  homeDir?: string;
  platform?: NodeJS.Platform;
}

interface Machine {
  hostProjectRoot: string;
  env: NodeJS.ProcessEnv;
  homeDir: string;
  platform: NodeJS.Platform;
}

type SettingsHomeSwitch = Extract<
  AcpLocalSkillsSwitch,
  { kind: "settings-home" }
>;
type JsonEnvSwitch = Extract<AcpLocalSkillsSwitch, { kind: "json-env" }>;

function valueOf(env: NodeJS.ProcessEnv, name: string): string | undefined {
  const value = Object.hasOwn(env, name) ? env[name] : undefined;
  return value === "" ? undefined : value;
}

/** The folder the agent reads when the owner starts it: the variable's, else the default under the home. */
function ownerFolderOf(change: SettingsHomeSwitch, machine: Machine): string {
  const named = valueOf(machine.env, change.variable);
  if (change.isHome) return path.join(named ?? machine.homeDir, change.folder);
  return named ?? path.join(machine.homeDir, change.folder);
}

/** One folder per agent and project, so two projects never write the same one. */
function linkedRootOf(agent: AcpAgentName, hostProjectRoot: string): string {
  const hash = createHash("sha256")
    .update(path.resolve(hostProjectRoot))
    .digest("hex")
    .slice(0, ACP_HOME_HASH_LENGTH);
  return path.join(machineConfigDir(), ACP_HOMES_DIR_NAME, agent, hash);
}

function filesystemRoots(folders: readonly string[]): string[] {
  return [...new Set(folders.map((folder) => path.parse(folder).root))];
}

function settingsOf(
  change: SettingsHomeSwitch,
  machine: Machine,
  linkedFolder: string,
): AcpSettingsObject {
  if (change.rootsKey === undefined) return change.settings;
  return {
    ...change.settings,
    [change.rootsKey]: filesystemRoots([
      machine.hostProjectRoot,
      machine.homeDir,
      linkedFolder,
    ]),
  };
}

async function launchOnLinkedFolder(
  agent: AcpAgentName,
  launch: AcpLaunch,
  change: SettingsHomeSwitch,
  machine: Machine,
): Promise<AcpLaunch> {
  const root = linkedRootOf(agent, machine.hostProjectRoot);
  const linkedFolder = change.isHome ? path.join(root, change.folder) : root;
  await buildLinkedFolder({
    ownerFolder: ownerFolderOf(change, machine),
    linkedFolder,
    settings: settingsOf(change, machine, linkedFolder),
    sessionEntries: change.sessionEntries,
    platform: machine.platform,
  });
  return { ...launch, env: { ...launch.env, [change.variable]: root } };
}

/** What the owner set the variable to, as an object: nothing when it is unset, and nothing but a warning when it is no JSON object. */
function ownerValueOf(
  variable: string,
  text: string | undefined,
): AcpSettingsObject {
  if (text === undefined) return {};
  try {
    return parseSettingsFile(text);
  } catch {
    console.warn(
      `${ACP_LOG_PREFIX} ${variable} is not a JSON object, so the agent starts on the sidecar's value alone`,
    );
    return {};
  }
}

function launchWithEnvSwitch(
  launch: AcpLaunch,
  change: JsonEnvSwitch,
  machine: Machine,
): AcpLaunch {
  const owner = ownerValueOf(
    change.variable,
    valueOf(machine.env, change.variable),
  );
  const merged = mergeSwitch(owner, change.value);
  return {
    ...launch,
    env: { ...launch.env, [change.variable]: JSON.stringify(merged) },
  };
}

/**
 * The launch to start an agent with: with Machine-local skills on, the launch
 * as it is; with it off, one that turns the agent's own skill folders off, so
 * the only skills a session has are those the sidecar serves through
 * `load_skill`. Every start of an agent goes through it, the sign-in check
 * included.
 */
export async function applyLocalSkillsSwitch(
  agent: AcpAgentName,
  launch: AcpLaunch,
  context: LocalSkillsContext,
): Promise<AcpLaunch> {
  if (context.allowLocalSkills) return launch;
  const machine: Machine = {
    hostProjectRoot: context.hostProjectRoot,
    env: context.env ?? process.env,
    homeDir: context.homeDir ?? os.homedir(),
    platform: context.platform ?? process.platform,
  };
  const change = ACP_AGENTS[agent].localSkillsOff;
  return change.kind === "settings-home"
    ? launchOnLinkedFolder(agent, launch, change, machine)
    : launchWithEnvSwitch(launch, change, machine);
}
