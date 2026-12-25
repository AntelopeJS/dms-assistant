/**
 * Shell control operators: a command made of several of these is judged
 * segment by segment, never by its first words alone.
 */
const SEGMENT_SEPARATORS = /&&|\|\||;|\||\n/;
const SEGMENT_BREAK = ";";
/**
 * Constructs whose effect a prefix cannot vouch for: command substitution,
 * backticks and redirections. A command holding one never matches a rule.
 */
const UNRULABLE_CONSTRUCTS = /`|\$\(|\$\{\s|>|</;
/**
 * What a shell reads as one piece: a comment, an escaped character, `$$`,
 * quoted text, and the operators and redirections of several characters. An
 * `&` or a parenthesis outside them ends a command.
 */
const SHELL_PIECES =
  /(?:^|[ \t\n;|&()])#[^\n]*|\\[^]|\$\$|\$'(?:\\[^]|[^'\\])*'|'[^']*'|"(?:\\[^]|[^"\\])*"|&&|[<>]&|&>|[&()]/g;
const COMMENT_PIECE = /^[ \t\n;|&()]?#/;
const COMMAND_ENDS = /[&()]/g;
/** Constructs that nest quotes in quotes, where no piece can be told apart. */
const NESTED_QUOTING = /`|\$[({[]|<</;
const NESTED_COMMAND_ENDS = /[&()`]|\$\{\s/g;
/** Words a shell reads before a command, in a group, a condition or a loop. */
const LEADING_KEYWORDS: ReadonlySet<string> = new Set([
  "{",
  "!",
  "if",
  "then",
  "elif",
  "else",
  "while",
  "until",
  "do",
  "time",
  "coproc",
]);
/**
 * A command that only starts a system shell on a quoted script, the form Codex
 * reports each command in. The script is the group. A shell anywhere else, such
 * as `./bash`, may be a file of the project, so its script vouches for nothing.
 */
const SHELL_SCRIPT =
  /^\s*(?:\/(?:usr\/|usr\/local\/|opt\/homebrew\/)?bin\/)?(?:ba|da|k|z)?sh\s+-l?c\s+((?:'[^']*'|"(?:\\[^]|[^"\\$`])*"|\\[^]|[\w./:=@%+,-])+)\s*$/;
const QUOTED_PARTS = /'([^']*)'|"((?:\\[^]|[^"\\])*)"|\\([^])/g;
const DOUBLE_QUOTE_ESCAPES = /\\([\\"$`])/g;
/** A shell started on a script given as its argument, on any platform. */
const RUNS_SCRIPT_ARGUMENT =
  /^(?:"[^"]*[\\/]|'[^']*[\\/]|\S*[\\/])?(?:\w*sh|powershell|cmd)(?:\.exe)?["']?\s+(?:[-/]\S+\s+)*[-/]\w*c(?:ommand)?(?:\s|$)/i;
const WHITESPACE = /\s+/;
const FLAG_PREFIX = "-";
/** Words of a command a "command" rule keeps: `pnpm test`, `git status`. */
const COMMAND_RULE_WORDS = 2;

const ADD_VERBS: readonly string[] = ["add"];
/** `install` / `i` add a dependency only when they name a package. */
const INSTALL_VERBS: readonly string[] = ["install", "i"];
const REMOVE_VERBS: readonly string[] = ["remove", "rm", "uninstall", "un"];
/** Flags that take the next word as their value, so it is not the verb. */
const VALUE_FLAGS: readonly string[] = [
  "--filter",
  "-F",
  "--dir",
  "-C",
  "--prefix",
  "--cwd",
];

const LOCKFILE_BY_MANAGER = new Map<string, string>([
  ["pnpm", "pnpm-lock.yaml"],
  ["npm", "package-lock.json"],
  ["yarn", "yarn.lock"],
  ["bun", "bun.lock"],
]);
const PACKAGE_MANIFEST = "package.json";

/** Words that name a package manager, a package runner or an install. */
const PACKAGE_TOOL_WORDS: ReadonlySet<string> = new Set([
  ...LOCKFILE_BY_MANAGER.keys(),
  "yarnpkg",
  "npx",
  "pnpx",
  "bunx",
  "corepack",
  "install",
]);
const NON_WORD_CHARACTERS = /[^a-z0-9]+/;
/**
 * Characters that end a path in a shell command or in the script it runs, a
 * backslash that escapes a quote (`\"`) included.
 */
const PATH_DELIMITERS = /(?:[\s"'`;|&()<>=,{}[\]]|\\(?=["'`]))+/g;
/** Closing (`</svg>`) and self-closing (`/>`) markup tags, which name no path. */
const MARKUP_TAG_ENDS = /<\/[A-Za-z][\w:.-]*\s*>|\/>/g;
const HOME_VARIABLE = /\$\{?HOME\}?(?![A-Za-z0-9_])/g;
const HOME_SHORTHAND = "~";
const ROOTED_PATH = /^(?:[\\/~]|[A-Za-z]:[\\/])/;
const PATH_SEGMENT_SEPARATOR = /[\\/]/;
const PARENT_SEGMENT = "..";
const DEVICE_PATHS: ReadonlySet<string> = new Set([
  "/dev/null",
  "/dev/stdin",
  "/dev/stdout",
  "/dev/stderr",
]);

type DependencyEffect = "adds_dependency" | "removes_dependency";

export interface DependencyChange {
  effect: DependencyEffect;
  touches: string[];
}

interface VerbAt {
  verb: string;
  rest: string[];
}

function unquote(text: string): string {
  return text.replace(
    QUOTED_PARTS,
    (_part, single?: string, double?: string, escaped?: string) =>
      single ?? double?.replace(DOUBLE_QUOTE_ESCAPES, "$1") ?? escaped ?? "",
  );
}

/** What a command runs: the script of `zsh -lc '…'`, or the command itself. */
function scriptOf(command: string): string {
  const quoted = SHELL_SCRIPT.exec(command)?.[1];
  return quoted === undefined ? command : scriptOf(unquote(quoted));
}

/** Writes each `&` and parenthesis that ends a command as a segment separator. */
function breakAtCommandEnds(script: string): string {
  if (NESTED_QUOTING.test(script)) {
    return script.replace(NESTED_COMMAND_ENDS, SEGMENT_BREAK);
  }
  return script.replace(SHELL_PIECES, (piece) =>
    piece.length === 1 || COMMENT_PIECE.test(piece)
      ? piece.replace(COMMAND_ENDS, SEGMENT_BREAK)
      : piece,
  );
}

function splitSegments(script: string): string[] {
  return breakAtCommandEnds(script)
    .split(SEGMENT_SEPARATORS)
    .map((segment) => segment.trim())
    .filter((segment) => segment.length > 0);
}

function words(segment: string): string[] {
  return segment.split(WHITESPACE).filter((word) => word.length > 0);
}

function findVerb(args: string[]): VerbAt | null {
  for (let i = 0; i < args.length; i++) {
    const word = args[i];
    if (word === undefined) break;
    if (VALUE_FLAGS.includes(word)) {
      i++;
      continue;
    }
    if (word.startsWith(FLAG_PREFIX)) continue;
    return { verb: word, rest: args.slice(i + 1) };
  }
  return null;
}

function namesPackage(rest: string[]): boolean {
  return rest.some((word) => !word.startsWith(FLAG_PREFIX));
}

function effectOfVerb(at: VerbAt): DependencyEffect | null {
  if (ADD_VERBS.includes(at.verb)) return "adds_dependency";
  if (REMOVE_VERBS.includes(at.verb)) return "removes_dependency";
  if (INSTALL_VERBS.includes(at.verb) && namesPackage(at.rest)) {
    return "adds_dependency";
  }
  return null;
}

function segmentChange(segment: string): DependencyChange | null {
  const all = words(segment);
  const start = all.findIndex((word) => !LEADING_KEYWORDS.has(word));
  const [manager, ...args] = all.slice(Math.max(start, 0));
  const lockfile =
    manager === undefined ? undefined : LOCKFILE_BY_MANAGER.get(manager);
  if (lockfile === undefined) return null;
  const at = findVerb(args);
  const effect = at === null ? null : effectOfVerb(at);
  if (effect === null) return null;
  return { effect, touches: [PACKAGE_MANIFEST, lockfile] };
}

/** Whether a shell command adds or removes a dependency, and what it edits. */
export function detectDependencyChange(
  command: string,
): DependencyChange | null {
  for (const segment of splitSegments(scriptOf(command))) {
    const change = segmentChange(segment);
    if (change !== null) return change;
  }
  return null;
}

/**
 * Whether a command names a package manager, a package runner or an install
 * anywhere in it, the script of `sh -c` or `node -e` included.
 */
export function namesPackageTool(command: string): boolean {
  return command
    .toLowerCase()
    .split(NON_WORD_CHARACTERS)
    .some((word) => PACKAGE_TOOL_WORDS.has(word));
}

/**
 * Every word of a command that may be a path, the script of `sh -c` or
 * `node -e` included, with `$HOME` written `~`. Device files such as
 * `/dev/null` and the ends of markup tags such as `</svg>` are left out.
 */
export function namedPaths(command: string): string[] {
  return command
    .replace(HOME_VARIABLE, HOME_SHORTHAND)
    .replace(MARKUP_TAG_ENDS, " ")
    .split(PATH_DELIMITERS)
    .filter((token) => token.length > 0 && !DEVICE_PATHS.has(token));
}

/**
 * Whether a path may lie outside the working directory: rooted (`/`, `~`, a
 * drive) or climbing with `..`.
 */
export function leavesCwd(path: string): boolean {
  return (
    ROOTED_PATH.test(path) ||
    path.split(PATH_SEGMENT_SEPARATOR).includes(PARENT_SEGMENT)
  );
}

/**
 * The prefix a "command" rule for this command would allow, if any. A shell
 * given a script this module cannot read has none: its prefix names no command.
 */
export function commandRulePrefix(command: string): string | null {
  const script = scriptOf(command);
  if (UNRULABLE_CONSTRUCTS.test(script)) return null;
  const segments = splitSegments(script);
  const [segment] = segments;
  if (segments.length !== 1 || segment === undefined) return null;
  if (RUNS_SCRIPT_ARGUMENT.test(segment)) return null;
  const prefix = words(segment).slice(0, COMMAND_RULE_WORDS).join(" ");
  return prefix.length > 0 ? prefix : null;
}

function startsWithWords(segment: string, prefix: string): boolean {
  const normalized = words(segment).join(" ");
  return normalized === prefix || normalized.startsWith(`${prefix} `);
}

/**
 * Whether every segment of `command` starts with one of the allowed prefixes.
 * Substitutions and redirections never match: their effect is not in the prefix.
 */
export function isCommandCovered(
  command: string,
  prefixes: readonly string[],
): boolean {
  const script = scriptOf(command);
  if (prefixes.length === 0 || UNRULABLE_CONSTRUCTS.test(script)) {
    return false;
  }
  const segments = splitSegments(script);
  if (segments.length === 0) return false;
  return segments.every((segment) =>
    prefixes.some((prefix) => startsWithWords(segment, prefix)),
  );
}
