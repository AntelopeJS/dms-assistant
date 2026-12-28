import { readdirSync, readFileSync } from "node:fs";
import { join, matchesGlob } from "node:path";
import { parseEnv } from "node:util";
import {
  AGENT_REQUIRED_ENV_NAMES,
  SECRET_FILE_NAME,
  SECRET_FILE_NAME_PREFIX,
  SECRET_FILE_SAMPLE_NAME,
  SECRET_FILE_TEMPLATE_NAMES,
} from "../constants/project-secrets.js";
import { writeTarget } from "./write-target.js";

type Environment = Record<string, string | undefined>;

const PATH_SEPARATOR = /[\\/]/;
const GLOB_SYNTAX = /[*?[{]/;
const MAX_GLOB_LENGTH = 1024;
const MAX_GLOB_CHOICES = 256;
const BRACE_LIST = /\{([^{}]*,[^{}]*)\}/;
const GLOB_PIECE = /^(?:\[[^\]]+\]|[^])/;

/** `text` as a glob that matches it in any letter case, such as `.[eE][nN][vV]`. */
export function caselessGlob(text: string): string {
  return text
    .split("")
    .map((character) => {
      const lower = character.toLowerCase();
      const upper = character.toUpperCase();
      return lower === upper ? character : `[${lower}${upper}]`;
    })
    .join("");
}

/**
 * True when `filePath` is one of the project's secret files: `.env` or
 * `.env.<anything>`, except the committed templates. Only the file name counts.
 */
export function isSecretFile(filePath: string): boolean {
  const name = (filePath.split(PATH_SEPARATOR).at(-1) ?? "").toLowerCase();
  if (SECRET_FILE_TEMPLATE_NAMES.has(name)) return false;
  return name === SECRET_FILE_NAME || name.startsWith(SECRET_FILE_NAME_PREFIX);
}

/**
 * True when a tool call on `filePath` would reach a secret file: the path
 * names one, or a link on the way leads to one, a link whose target does not
 * exist yet included. A relative path is taken from `cwd`. A path whose links
 * cannot be followed, such as a loop, is refused.
 */
export async function reachesSecretFile(
  filePath: string,
  cwd: string,
): Promise<boolean> {
  if (isSecretFile(filePath)) return true;
  const target = writeTarget(filePath, cwd);
  return target === undefined || isSecretFile(target);
}

/** `pattern` once for each choice its braces list; undefined when there are too many. */
function braceChoices(pattern: string): string[] | undefined {
  const list = BRACE_LIST.exec(pattern);
  if (list === null) return [pattern];
  const head = pattern.slice(0, list.index);
  const tail = pattern.slice(list.index + list[0].length);
  const choices: string[] = [];
  for (const choice of (list[1] ?? "").split(",")) {
    const texts = braceChoices(head + choice + tail);
    if (texts === undefined) return undefined;
    choices.push(...texts);
    if (choices.length > MAX_GLOB_CHOICES) return undefined;
  }
  return choices;
}

/** Whether some `.env` or `.env.<name>` matches the brace-free glob `name`. */
function canMatchSecretFile(name: string): boolean {
  let rest = name;
  for (const [index, character] of SECRET_FILE_NAME_PREFIX.split(
    "",
  ).entries()) {
    if (rest === "") return index === SECRET_FILE_NAME.length;
    const piece = GLOB_PIECE.exec(rest)?.[0] ?? "";
    if (piece === "*") return index > 0;
    if (index === 0 && piece === "?") return false;
    if (!matchesGlob(`x${character}`, `x${piece}`)) return false;
    rest = rest.slice(piece.length);
  }
  return true;
}

/**
 * True when the file-name glob `pattern` matches a secret file: the last
 * segment of one of its brace choices, in any letter case, matches `.env` or a
 * `.env.<name>`. A wildcard does not match the leading dot, so `*` and
 * `**` do not reach `.env`, and an exclusion such as `!.env` reaches nothing.
 * A glob too long to match counts as one that does.
 */
export function globReachesSecretFile(pattern: string): boolean {
  if (pattern.startsWith("!")) return false;
  if (!GLOB_SYNTAX.test(pattern)) return isSecretFile(pattern);
  const choices =
    pattern.length > MAX_GLOB_LENGTH ? undefined : braceChoices(pattern);
  if (choices === undefined) return true;
  return choices.some((choice) => {
    const name = (choice.split(PATH_SEPARATOR).at(-1) ?? "").toLowerCase();
    if (!GLOB_SYNTAX.test(name)) return isSecretFile(name);
    return (
      matchesGlob(SECRET_FILE_NAME, name) ||
      matchesGlob(SECRET_FILE_SAMPLE_NAME, name) ||
      canMatchSecretFile(name)
    );
  });
}

function globPatterns(glob: string): string[] {
  return glob
    .split(/\s+/)
    .flatMap((pattern) =>
      pattern.includes("{") && pattern.includes("}")
        ? [pattern]
        : pattern.split(","),
    )
    .filter((pattern) => pattern !== "");
}

/**
 * True when one of the file-name globs a search tool takes in `glob`, separated
 * by white space or commas, matches a secret file.
 */
export function searchGlobReachesSecretFile(glob: string): boolean {
  return globPatterns(glob).some(globReachesSecretFile);
}

/**
 * Globs that leave every `.env` and `.env.<name>` out of a directory search,
 * the committed templates included, in any letter case.
 */
export const SECRET_FILE_SEARCH_EXCLUSIONS: readonly string[] = [
  SECRET_FILE_NAME,
  `${SECRET_FILE_NAME_PREFIX}*`,
].map((glob) => `!${caselessGlob(glob)}`);

function readSecretFile(path: string): string {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return "";
  }
}

function listProjectRoot(projectRoot: string): string[] {
  try {
    return readdirSync(projectRoot);
  } catch {
    return [];
  }
}

function secretVariableNames(projectRoot: string): Set<string> {
  const names = new Set<string>();
  for (const entry of listProjectRoot(projectRoot)) {
    if (!isSecretFile(entry)) continue;
    const assigned = parseEnv(readSecretFile(join(projectRoot, entry)));
    for (const name of Object.keys(assigned)) names.add(name);
  }
  return names;
}

function isRequiredByAgent(name: string): boolean {
  return AGENT_REQUIRED_ENV_NAMES.has(name.toUpperCase());
}

function withoutSecrets(
  baseEnv: Environment,
  secretNames: ReadonlySet<string>,
) {
  return Object.fromEntries(
    Object.entries(baseEnv).filter(
      ([name]) => isRequiredByAgent(name) || !secretNames.has(name),
    ),
  );
}

/**
 * The environment an agent process starts with: the base one, minus the
 * variables the secret files directly in `projectRoot` assign. The variables
 * the agent needs to run stay.
 */
export function agentEnvironment(baseEnv: Environment, projectRoot: string) {
  return withoutSecrets(baseEnv, secretVariableNames(projectRoot));
}
