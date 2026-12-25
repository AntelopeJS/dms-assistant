import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve, sep } from "node:path";
import { PLATFORM_WINDOWS } from "../constants/platform.js";
import type { ToolItem, ToolItemOf } from "../protocol/tool-items.js";
import { writesUnder } from "./write-target.js";

/**
 * The roots under which read-only file tools are auto-allowed: the host project
 * plus the on-disk location of every loaded module. The module paths come from
 * `@antelopejs/interface-core` (GetModuleInfo.localPath) and are passed in at
 * spawn — we never guess where modules live.
 */
export function resolveReadRoots(
  hostProjectRoot: string,
  moduleRoots: readonly string[],
): string[] {
  const roots = new Set<string>([resolve(hostProjectRoot)]);
  for (const moduleRoot of moduleRoots) {
    if (moduleRoot.length > 0) roots.add(resolve(moduleRoot));
  }
  return [...roots];
}

const HOME_PREFIX = "~/";

const MSYS_DRIVE_PATH = /^\/([a-z])\//i;

function withWindowsDrive(path: string): string {
  if (process.platform !== PLATFORM_WINDOWS) return path;
  const drive = MSYS_DRIVE_PATH.exec(path)?.[1];
  return drive === undefined
    ? path
    : `${drive.toUpperCase()}:${path.slice(2).replaceAll("/", "\\")}`;
}

/**
 * A tool's path argument as the CLI opens it: trimmed, with `~` expanded, and
 * on Windows an MSYS drive path such as `/c/Users` taken as `C:\Users`.
 */
export function asTheCliReadsIt(path: string): string {
  const trimmed = path.trim();
  if (trimmed === "~") return homedir();
  return trimmed.startsWith(HOME_PREFIX)
    ? join(homedir(), trimmed.slice(HOME_PREFIX.length))
    : withWindowsDrive(trimmed);
}

const SEGMENT_SEPARATOR = /[\\/]/;
const ROOTED_PATTERN = /^(?:[\\/~]|[A-Za-z]:)/;
const PARENT_SEGMENT = "..";

const TRANSCRIPT_EXTENSION = ".jsonl";
const TOOL_RESULTS_DIRECTORY = "tool-results";

/**
 * The folder Claude Code saves this session's oversized tool results in, beside
 * its transcript (`<project>/<session>.jsonl` holds `<project>/<session>/`).
 * Undefined unless `transcriptPath` is the transcript of `sessionId` itself,
 * which a subagent's transcript is not.
 */
export function sessionToolResultsRoot(
  sessionId: string,
  transcriptPath: string,
): string | undefined {
  if (sessionId.length === 0 || !isAbsolute(transcriptPath)) return undefined;
  if (basename(transcriptPath) !== `${sessionId}${TRANSCRIPT_EXTENSION}`) {
    return undefined;
  }
  return join(dirname(transcriptPath), sessionId, TOOL_RESULTS_DIRECTORY);
}

function isWithin(root: string, target: string): boolean {
  return target === root || target.startsWith(`${root}${sep}`);
}

function segmentsOf(path: string): string[] {
  return path.split(SEGMENT_SEPARATOR);
}

function hasPaddedSegment(path: string): boolean {
  return segmentsOf(path).some((segment) => segment !== segment.trim());
}

type ReadItem = ToolItemOf<"file_read"> | ToolItemOf<"file_search">;

function isReadItem(item: ToolItem): item is ReadItem {
  return item.type === "file_read" || item.type === "file_search";
}

/**
 * Whether a file-name search's pattern provably stays under its search
 * directory: relative, with no `..` segment and no segment padded with white
 * space. Any other pattern, an absolute or drive one included, is the
 * person's to allow.
 */
function isPatternPlaceable(item: ReadItem): boolean {
  if (item.type !== "file_search" || item.scope !== "names") return true;
  const trimmed = item.pattern.trim();
  if (ROOTED_PATTERN.test(trimmed) || hasPaddedSegment(trimmed)) return false;
  return !segmentsOf(trimmed).includes(PARENT_SEGMENT);
}

/**
 * True only when `item` reads or searches files and provably stays inside one
 * of the allowed roots; anything the check cannot place goes to the person, so
 * a CLI parsing detail it misses costs a question, never an unasked read. A
 * missing/blank path means the project cwd. A path is read as the CLI reads it
 * (`~` expanded, trimmed) and must have no segment padded with white space; a
 * file-name search's pattern must pass {@link isPatternPlaceable}. `..`
 * segments in a path are collapsed by resolve(), so they can't escape a root.
 */
export function isAutoAllowedRead(
  item: ToolItem,
  roots: readonly string[],
  cwd: string,
): boolean {
  if (!isReadItem(item) || !isPatternPlaceable(item)) return false;
  return isPathInsideRoots(item.path, roots, cwd);
}

/**
 * Whether `path`, read as the CLI reads it and resolved against `cwd`, lies
 * under one of `roots`, as written and where its links lead. A blank path means
 * `cwd`; a path with a segment padded with white space is never inside.
 */
export function isPathInsideRoots(
  path: string,
  roots: readonly string[],
  cwd: string,
): boolean {
  const read = asTheCliReadsIt(path);
  if (hasPaddedSegment(read)) return false;
  const target = resolve(read.length === 0 ? cwd : resolve(cwd, read));
  return (
    roots.some((root) => isWithin(root, target)) &&
    writesUnder(target, cwd, roots)
  );
}
