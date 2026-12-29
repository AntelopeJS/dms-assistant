import { basename } from "node:path";
import {
  ASSISTANT_STATE_PATH,
  ASSISTANT_WORK_FOLDERS,
  DEPENDENCY_FILE_NAMES,
  DEPENDENCY_PATHS,
  GIT_HOOK_PATHS,
  MODULE_CONFIG_FILE_PATTERN,
  PROJECT_CONFIG_FILE_NAME,
  PROJECT_STATE_PATH,
  SCOPED_MODULE_CONFIG_PREFIX,
} from "../constants/permissions.js";
import { machineConfigDir } from "../state/machine-config-dir.js";
import { writeTarget } from "./write-target.js";

const ANY_TRAILING_SEGMENTS = "**";

const patternsOf = (paths: readonly string[]): string[][] =>
  paths.map((path) => path.split("/"));

const GIT_HOOK_PATTERNS = patternsOf(GIT_HOOK_PATHS);
const DEPENDENCY_PATTERNS = patternsOf(DEPENDENCY_PATHS);
const ASSISTANT_STATE_PATTERN = ASSISTANT_STATE_PATH.split("/");
const ASSISTANT_WORK_PATTERNS = patternsOf(
  ASSISTANT_WORK_FOLDERS.flatMap((folder) => [
    folder,
    `${folder}/${ANY_TRAILING_SEGMENTS}`,
  ]),
);

function pathSegments(path: string): string[] {
  return path
    .toLowerCase()
    .split(/[\\/]/)
    .filter((segment) => segment.length > 0);
}

function matchesAt(
  segments: readonly string[],
  parts: readonly string[],
  start: number,
): boolean {
  return parts.every((part, index) => segments[start + index] === part);
}

function isUnder(
  segments: readonly string[],
  parts: readonly string[],
): boolean {
  return segments.some(
    (_segment, start) =>
      start + parts.length < segments.length &&
      matchesAt(segments, parts, start),
  );
}

function endsWith(
  segments: readonly string[],
  parts: readonly string[],
): boolean {
  const start = segments.length - parts.length;
  return start >= 0 && matchesAt(segments, parts, start);
}

function matchesPathEnding(
  segments: readonly string[],
  pattern: readonly string[],
): boolean {
  return pattern.at(-1) === ANY_TRAILING_SEGMENTS
    ? isUnder(segments, pattern.slice(0, -1))
    : endsWith(segments, pattern);
}

/**
 * Whether a write to `path`, resolved, touches a file `isNamed` tells by its
 * path: the path's own name, or the place its links lead to. A path whose links
 * cannot be followed counts as one.
 */
function leadsTo(path: string, isNamed: (path: string) => boolean): boolean {
  if (isNamed(path)) return true;
  const target = writeTarget(path, process.cwd());
  return target === undefined || isNamed(target);
}

function matchesAny(
  path: string,
  patterns: ReadonlyArray<readonly string[]>,
): boolean {
  const segments = pathSegments(path);
  return patterns.some((pattern) => matchesPathEnding(segments, pattern));
}

function namesGitHook(path: string): boolean {
  return matchesAny(path, GIT_HOOK_PATTERNS);
}

/**
 * Whether `path`, resolved, is a file that makes git run code (see
 * GIT_HOOK_PATHS), by its own name or through a link. Matched anywhere on disk,
 * case-insensitively. A path whose links cannot be followed counts as one.
 */
export function isGitHookFile(path: string): boolean {
  return leadsTo(path, namesGitHook);
}

const GIT_FILE_NAME = ".git";

/**
 * Whether `path`, resolved, is the `.git` file of a worktree or a submodule, by
 * its own name or through a link. It names the folder git reads its hooks and
 * its config from, so writing it can make git run code.
 */
export function isGitFile(path: string): boolean {
  return leadsTo(path, (named) => pathSegments(named).at(-1) === GIT_FILE_NAME);
}

function namesDependencyFile(path: string): boolean {
  return (
    DEPENDENCY_FILE_NAMES.has(basename(path).toLowerCase()) ||
    matchesAny(path, DEPENDENCY_PATTERNS)
  );
}

/**
 * Whether `path`, resolved, is a dependency file by its own name or through a
 * link, anywhere on disk, case-insensitively. A path whose links cannot be
 * followed counts as one.
 */
export function isDependencyFile(path: string): boolean {
  return leadsTo(path, namesDependencyFile);
}

/**
 * The machine's folder without its drive, which Windows also names `\\?\C:`
 * and `\\localhost\C$`.
 */
function machineStatePatterns(): string[][] {
  const folder = machineConfigDir();
  const parts = pathSegments(writeTarget(folder, folder) ?? folder).filter(
    (segment) => !segment.endsWith(":"),
  );
  return [parts, [...parts, ANY_TRAILING_SEGMENTS]];
}

function namesAssistantState(path: string): boolean {
  return matchesAny(path, [ASSISTANT_STATE_PATTERN, ...machineStatePatterns()]);
}

/**
 * Whether `path`, resolved, is a file the assistant keeps its own settings and
 * state in, by its own name or through a link: in a project, or in the folder
 * it keeps for the machine. A path whose links cannot be followed counts as one.
 */
export function isAssistantStateFile(path: string): boolean {
  return leadsTo(path, namesAssistantState);
}

/**
 * Whether a command that names `path`, resolved, reaches the assistant's own
 * state: {@link isAssistantStateFile}, without the skills and the attached
 * files the agent works with.
 */
export function isAssistantStateOfCommand(path: string): boolean {
  return leadsTo(
    path,
    (named) =>
      namesAssistantState(named) && !matchesAny(named, ASSISTANT_WORK_PATTERNS),
  );
}

const GUARDED_FOLDERS = patternsOf([
  ...GIT_HOOK_PATHS,
  ...DEPENDENCY_PATHS,
  PROJECT_STATE_PATH,
  ASSISTANT_STATE_PATH,
])
  .filter((parts) => parts.at(-1) === ANY_TRAILING_SEGMENTS)
  .map((parts) => parts.slice(0, -1));

function namesGuardedFolder(path: string): boolean {
  const segments = pathSegments(path);
  return (
    GUARDED_FOLDERS.some((folder) => endsWith(segments, folder)) ||
    segments.at(-1)?.startsWith(SCOPED_MODULE_CONFIG_PREFIX) === true
  );
}

/**
 * Whether `path`, resolved, is a folder whose files always ask, such as `.git`,
 * by its own name or through a link. A command that copies, moves or enters one
 * reaches those files without naming them.
 */
export function isGuardedFolder(path: string): boolean {
  return leadsTo(path, namesGuardedFolder);
}

const PROJECT_STATE_PATTERN = PROJECT_STATE_PATH.split("/");

function namesProjectConfig(path: string): boolean {
  const segments = pathSegments(path);
  const name = segments.at(-1) ?? "";
  const scoped =
    segments.at(-2)?.startsWith(SCOPED_MODULE_CONFIG_PREFIX) === true &&
    name.endsWith(".json");
  return (
    name === PROJECT_CONFIG_FILE_NAME ||
    MODULE_CONFIG_FILE_PATTERN.test(name) ||
    scoped ||
    matchesPathEnding(segments, PROJECT_STATE_PATTERN)
  );
}

/**
 * Whether `path`, resolved, is a file AntelopeJS core reads a project's
 * configuration from, by its own name or through a link: `antelope.config.ts`,
 * an `antelope.*.json` merged into a module's config (a scoped module's
 * `antelope.@scope/name.json` included), or a file under `.antelope/`. Matched
 * anywhere on disk, case-insensitively. A path whose links cannot be followed
 * counts as one.
 */
export function isProjectConfigFile(path: string): boolean {
  return leadsTo(path, namesProjectConfig);
}
