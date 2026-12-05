import { z } from "zod";
import { isAbsolute, relative, resolve, sep } from "node:path";

const POSIX_SEPARATOR = "/";
const PARENT_SEGMENT = "..";

/** The arguments a tool call carries: an object keyed by argument name, empty when the call sent anything else. */
export const ToolArgsSchema = z.record(z.string(), z.unknown()).catch({});
export type ToolArgs = z.infer<typeof ToolArgsSchema>;

const StringSchema = z.string();

/** The string argument `key`, empty or not; undefined when it is absent or not a string. */
export function readStringArg(args: ToolArgs, key: string): string | undefined {
  if (!Object.hasOwn(args, key)) return undefined;
  return StringSchema.safeParse(args[key]).data;
}

export function resolveInProject(root: string, target: string): string {
  return isAbsolute(target) ? resolve(target) : resolve(root, target);
}

/** `src/a.ts` for a path inside the project, the absolute path otherwise. */
export function projectRelative(root: string, absolutePath: string): string {
  const rel = relative(resolve(root), absolutePath);
  if (rel === "") return ".";
  if (rel.startsWith(PARENT_SEGMENT) || isAbsolute(rel)) return absolutePath;
  return rel.split(sep).join(POSIX_SEPARATOR);
}

export function isWithinDirectory(directory: string, target: string): boolean {
  return target === directory || target.startsWith(`${directory}${sep}`);
}
