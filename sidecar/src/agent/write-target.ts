import { lstatSync, readlinkSync, realpathSync } from "node:fs";
import {
  basename,
  dirname,
  isAbsolute,
  join,
  parse,
  resolve,
  sep,
} from "node:path";
import { z } from "zod";
import { isWithinDirectory } from "./edit-targets.js";

const MAX_LINK_HOPS = 40;
const PARENT_SEGMENT = "..";
const WINDOWS_SHORT_NAME = /~\d/;
const PATH_SEPARATOR = sep === "/" ? "/" : /[\\/]/;
const IGNORED_NAME_ENDING = /[. ]*(?::.*)?$/;

const notFoundSchema = z.object({
  code: z.enum(["ENOENT", "ENOTDIR", "ENAMETOOLONG"]),
});

class UnresolvablePathError extends Error {}

/**
 * The real path of `path`, through links, the parts that do not exist yet kept
 * by name. A part given by the short name Windows also has for it, such as
 * `ENV~1`, gets its full name.
 */
function realPath(path: string): string {
  try {
    return WINDOWS_SHORT_NAME.test(path)
      ? realpathSync.native(path)
      : realpathSync(path);
  } catch (error) {
    if (!notFoundSchema.safeParse(error).success)
      throw new UnresolvablePathError();
    const parent = dirname(path);
    if (parent === path) return path;
    return join(realPath(parent), basename(path));
  }
}

/** What the link at `path` names, or undefined when `path` is not a link. */
function linkText(path: string): string | undefined {
  try {
    return lstatSync(path).isSymbolicLink() ? readlinkSync(path) : undefined;
  } catch (error) {
    if (notFoundSchema.safeParse(error).success) return undefined;
    throw new UnresolvablePathError();
  }
}

/**
 * `path`, resolved, without what Windows ignores after a name: a stream such as
 * the `::$DATA` of `.env::$DATA`, which is the content of `.env`, and trailing
 * dots and spaces.
 */
function withoutIgnoredEndings(path: string): string {
  if (sep === "/") return path;
  const { root } = parse(path);
  const names = path.slice(root.length).split(sep);
  return join(
    root,
    ...names.map((name) => name.replace(IGNORED_NAME_ENDING, "")),
  );
}

function followLinks(path: string): string | undefined {
  let current = path;
  for (let hop = 0; hop < MAX_LINK_HOPS; hop += 1) {
    const named = withoutIgnoredEndings(current);
    current = join(realPath(dirname(named)), basename(named));
    const link = linkText(current);
    if (link === undefined) return realPath(current);
    current = resolve(dirname(current), link);
  }
  return undefined;
}

/**
 * Where a write to `path` lands, taken from `cwd` when relative: through every
 * link in its folders and at the path itself, a link whose target does not
 * exist yet included. Undefined when no answer is safe to give, as for a loop
 * of links or a folder that cannot be read.
 */
export function writeTarget(path: string, cwd: string): string | undefined {
  try {
    return followLinks(resolve(cwd, path));
  } catch (error) {
    if (error instanceof UnresolvablePathError) return undefined;
    throw error;
  }
}

/**
 * Where the system opens `path`, taken from `cwd` when relative: as
 * {@link writeTarget}, but a `..` leaves the folder a link before it leads to,
 * not the folder that holds the link. A shell hands a path over as written.
 */
export function openedTarget(path: string, cwd: string): string | undefined {
  const root = isAbsolute(path) ? parse(path).root : "";
  let current: string | undefined = root === "" ? cwd : root;
  for (const segment of path.slice(root.length).split(PATH_SEPARATOR)) {
    if (current === undefined) return undefined;
    current =
      segment === PARENT_SEGMENT
        ? parentOf(writeTarget(current, cwd))
        : join(current, segment);
  }
  return current === undefined ? undefined : writeTarget(current, cwd);
}

function parentOf(folder: string | undefined): string | undefined {
  return folder === undefined ? undefined : dirname(folder);
}

/**
 * Whether a write to `path`, taken from `cwd` when relative, lands under one of
 * `roots`: both the path and each root are followed through their links, so a
 * link inside a root that leads out of it, or a root reached through a link,
 * is judged by where the write really goes. False when no answer is safe to
 * give.
 */
export function writesUnder(
  path: string,
  cwd: string,
  roots: readonly string[],
): boolean {
  const target = writeTarget(path, cwd);
  if (target === undefined) return false;
  return roots.some((root) => {
    const real = writeTarget(root, root);
    return real !== undefined && isWithinDirectory(real, target);
  });
}
