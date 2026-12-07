import type { PermissionMode } from "@anthropic-ai/claude-agent-sdk";
import { homedir } from "node:os";
import { isAbsolute, join, relative } from "node:path";
import {
  isDependencyFile,
  isGitHookFile,
  isProjectConfigFile,
} from "../../agent/always-ask-files.js";
import {
  leavesCwd,
  namedPaths,
  namesPackageTool,
} from "../../agent/command-analysis.js";
import { readStringArg, resolveInProject } from "../../agent/edit-targets.js";
import { isAlwaysAsk } from "../../agent/permission-preview.js";
import { isSecretFile } from "../../agent/project-secrets.js";
import {
  asTheCliReadsIt,
  isAutoAllowedRead,
  isPathInsideRoots,
} from "../../agent/read-access.js";
import type { ItemArgs } from "../../agent/tool-items.js";
import { effectiveGenerationMode } from "../../builder/capability.js";
import { isAutoAllowedMcpTool } from "../../constants/mcp.js";
import type { TurnSettings } from "../../state/settings-types.js";
import { toolItemOf } from "../tool-items.js";
import { type ToolReach, toolReachOf } from "./tool-reach.js";

/** One call the CLI is about to run. */
export interface GuardedCall {
  toolName: string;
  args: ItemArgs;
}

/** What the guard reads about the session the call runs in. */
export interface GuardScope {
  /** Where read-only file tools run unasked. The safe-mode hook adds the session's `tool-results` folder. */
  readRoots: string[];
  hostProjectRoot: string;
  settings: TurnSettings;
}

type CallRule = (call: GuardedCall, scope: GuardScope) => boolean;

interface ReachPolicy {
  runsInSafeScope: CallRule;
  isLeftToClassifier: CallRule;
  isLeftToCli: CallRule;
  isLeftToPlan: CallRule;
}

const PLANS_DIRECTORY = join(homedir(), ".claude", "plans");

const always: CallRule = () => true;
const never: CallRule = () => false;

const isPlanFile: CallRule = (call) => {
  const filePath = readStringArg(call.args, "file_path");
  if (filePath === undefined || !isAbsolute(filePath)) return false;
  const inside = relative(PLANS_DIRECTORY, filePath);
  return inside.length > 0 && !inside.startsWith("..") && !isAbsolute(inside);
};

const isReadInsideRoots: CallRule = (call, scope) =>
  isAutoAllowedRead(
    toolItemOf(call.toolName, call.args),
    scope.readRoots,
    scope.hostProjectRoot,
  );

const isNotAlwaysAsk: CallRule = (call, scope) =>
  !isAlwaysAsk({
    item: toolItemOf(call.toolName, call.args),
    hostProjectRoot: scope.hostProjectRoot,
    alwaysAskDependencies: scope.settings.alwaysAskDependencies,
    alwaysAskBlockRemoval: scope.settings.alwaysAskBlockRemoval,
  });

const isCodeScope: CallRule = (_call, scope) =>
  effectiveGenerationMode(scope.settings.generationMode) === "vibe";

const OTHER_USER_HOME = /^~[^\\/]/;

const isGuardedFile = (path: string): boolean =>
  isDependencyFile(path) ||
  isGitHookFile(path) ||
  isProjectConfigFile(path) ||
  isSecretFile(path);

const isReviewablePath = (path: string, scope: GuardScope): boolean => {
  if (OTHER_USER_HOME.test(path)) return false;
  const resolved = resolveInProject(
    scope.hostProjectRoot,
    asTheCliReadsIt(path),
  );
  if (isGuardedFile(resolved)) return false;
  return (
    !leavesCwd(path) ||
    isPathInsideRoots(path, scope.readRoots, scope.hostProjectRoot)
  );
};

const isReviewableCommand: CallRule = (call, scope) => {
  const item = toolItemOf(call.toolName, call.args);
  if (item.type !== "command" || namesPackageTool(item.command)) return false;
  return (
    isNotAlwaysAsk(call, scope) &&
    namedPaths(item.command).every((path) => isReviewablePath(path, scope))
  );
};

const runsInThisSession: CallRule = (call) => call.args.isolation === undefined;

const POLICY_BY_REACH: Record<ToolReach, ReachPolicy> = {
  readsPath: {
    runsInSafeScope: always,
    isLeftToClassifier: isReadInsideRoots,
    isLeftToCli: always,
    isLeftToPlan: (call, scope) =>
      isReadInsideRoots(call, scope) || isPlanFile(call, scope),
  },
  editsFile: {
    runsInSafeScope: isPlanFile,
    isLeftToClassifier: isNotAlwaysAsk,
    isLeftToCli: isNotAlwaysAsk,
    isLeftToPlan: always,
  },
  runsCommand: {
    runsInSafeScope: never,
    isLeftToClassifier: isReviewableCommand,
    isLeftToCli: never,
    isLeftToPlan: never,
  },
  runsLater: {
    runsInSafeScope: never,
    isLeftToClassifier: never,
    isLeftToCli: always,
    isLeftToPlan: always,
  },
  fetchesWeb: {
    runsInSafeScope: always,
    isLeftToClassifier: isCodeScope,
    isLeftToCli: always,
    isLeftToPlan: always,
  },
  startsAgent: {
    runsInSafeScope: runsInThisSession,
    isLeftToClassifier: runsInThisSession,
    isLeftToCli: always,
    isLeftToPlan: always,
  },
  asksPerson: {
    runsInSafeScope: always,
    isLeftToClassifier: never,
    isLeftToCli: always,
    isLeftToPlan: always,
  },
  inert: {
    runsInSafeScope: always,
    isLeftToClassifier: always,
    isLeftToCli: always,
    isLeftToPlan: always,
  },
  reachesOutside: {
    runsInSafeScope: never,
    isLeftToClassifier: never,
    isLeftToCli: always,
    isLeftToPlan: always,
  },
};

type CliSettles = Exclude<keyof ReachPolicy, "runsInSafeScope">;

const STRICTEST_COLUMN: CliSettles = "isLeftToClassifier";

const COLUMN_BY_MODE = new Map<string, CliSettles>(
  Object.entries({
    default: "isLeftToCli",
    acceptEdits: "isLeftToCli",
    auto: "isLeftToClassifier",
    dontAsk: STRICTEST_COLUMN,
    bypassPermissions: STRICTEST_COLUMN,
    plan: "isLeftToPlan",
  } satisfies Record<PermissionMode, CliSettles>),
);

function cliSettlesIn(permissionMode: string | undefined): CliSettles {
  if (permissionMode === undefined) return STRICTEST_COLUMN;
  const column = COLUMN_BY_MODE.get(permissionMode);
  return column === undefined ? STRICTEST_COLUMN : column;
}

/** The module's own MCP tools and every DMS MCP tool, auto-allowed by `canUseTool` without a prompt. */
export function isFirstPartyMcpTool(toolName: string): boolean {
  return isAutoAllowedMcpTool(toolName);
}

/**
 * Whether Safe scope lets a call run: the module's own tools, every tool of
 * the DMS MCP, which a Safe chat starts with Safe access so the DMS itself
 * refuses what Safe refuses, and the built-in tools whose reach it allows.
 * Any other name is refused, a tool the CLI adds included.
 */
export function runsInSafeScope(call: GuardedCall, scope: GuardScope): boolean {
  if (isFirstPartyMcpTool(call.toolName)) return true;
  const reach = toolReachOf(call.toolName);
  if (reach === undefined) return false;
  return POLICY_BY_REACH[reach].runsInSafeScope(call, scope);
}

/**
 * Whether the sidecar, not the CLI, must decide a call in the permission mode
 * the CLI runs in. Auto review's classifier, the Ask first and Accept edits
 * rules and Plan only's read-only commands approve calls without ever asking
 * `canUseTool`, so the PreToolUse hook hands these to it: every command
 * outside auto, and in auto every command but a shell command that names no
 * package tool, no dependency, git hook, configuration or secret file and no
 * path outside the read roots; the always-ask set outside plan; a read
 * outside the read roots in auto and plan (whose classifier approves
 * read-only calls); and any name the table does not classify, a tool the CLI
 * adds included.
 */
export function isHostDecided(
  call: GuardedCall,
  scope: GuardScope,
  permissionMode: string | undefined,
): boolean {
  const column = cliSettlesIn(permissionMode);
  if (isFirstPartyMcpTool(call.toolName)) return true;
  const reach = toolReachOf(call.toolName);
  if (reach === undefined) return true;
  return !POLICY_BY_REACH[reach][column](call, scope);
}
