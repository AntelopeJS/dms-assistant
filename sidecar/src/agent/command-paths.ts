import { globSync, lstatSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join, resolve } from "node:path";
import { isLeadingKeyword, namedPaths } from "./command-analysis.js";
import { asTheCliReadsIt } from "./read-access.js";
import {
  hasQuotedCharacter,
  readShellCommands,
  type ShellCommand,
  type ShellWord,
  unquotedText,
} from "./shell-words.js";

/** A path a command may open, and the folder it is taken from when relative. */
export interface CommandPath {
  path: string;
  cwd: string;
}

/** What a command names once a shell has read it. */
export interface CommandReading {
  /** Its words, quotes joined and braces and known variables replaced. */
  words: string[];
  /** Every path among them, and each file a glob stands for. */
  paths: CommandPath[];
}

interface Reading {
  /** Every folder a command may run in: the first ones, and each one it enters. */
  folders: Set<string>;
  /** The texts each word may stand for, before the shell expands its globs. */
  words: string[];
  /** The values of the variables this module knows: `HOME`, and those of a `for` loop. */
  variables: Map<string, string[]>;
}

class UncertainCommandError extends Error {}

const MAX_SPELLINGS = 64;
const MAX_FOLDERS = 32;
const MAX_GLOB_ENTRIES = 2000;
const HOME = "HOME";
const HOME_FOLDER = "~/";

const BRACE_LIST = /\{([^{}]*,[^{}]*)\}/;
const BRACE_NUMBERS = /\{-?\d+\.\.-?\d+(?:\.\.-?\d+)?\}/g;
const BRACE_LETTERS = /\{[^{},]*\.\.[^{},]*\}/;
const GLOB = /[*?]|\[[^]*\]/;
const RECURSIVE_GLOB = /\*\*+/g;
/** Variables an environment does not hold by convention, so an unset one is empty. */
const LOOP_VARIABLE = /^[a-z_]\w*$/;
/** An option that names what a search leaves out, such as `--exclude-dir=.git`. */
const EXCLUSION_OPTION = /^--(?:exclude|ignore)(?:-dir|-pattern)?=/;

/** Commands that change how later words are read, or move to a folder no word names. */
const UNREADABLE_COMMANDS: ReadonlySet<string> = new Set([
  "alias",
  "eval",
  "popd",
  "pushd",
  "setopt",
  "shopt",
  "trap",
]);
const POSIX_SHELLS: ReadonlySet<string> = new Set([
  "ash",
  "bash",
  "dash",
  "ksh",
  "sh",
  "zsh",
]);
const OTHER_SHELLS: ReadonlySet<string> = new Set([
  "cmd.exe",
  "csh",
  "fish",
  "powershell",
  "powershell.exe",
  "pwsh",
  "tcsh",
]);
const PRINTING_COMMANDS: ReadonlySet<string> = new Set(["echo", "printf"]);
const SOURCING_COMMANDS: ReadonlySet<string> = new Set([".", "source"]);
const STANDARD_INPUT = "/dev/stdin";
const SHELL_OPTION = /^[-+]./;
const OPTIONS_END = "--";
const SCRIPT_FLAG = /^-\w*c\w*$/;
/** `-s`, which makes a shell read its script from its input whatever follows. */
const INPUT_FLAG = /^-\w*s\w*$/;
/** Shell options that take the next word as their value. */
const SHELL_VALUE_FLAG = /^(?:[-+]\w*[oO]\w*|--(?:rcfile|init-file))$/;
/** Short options, whose last one may hold its value: `-T.env`, `-sofile`. */
const SHORT_OPTIONS = /^-[A-Za-z0-9]+/;
/** What a program reads a path after: `@.env`, `HEAD:.env`, not `https://`. */
const PATH_MARKS = /@|:(?!\/\/)/g;
const FILE_URL = /file:\//i;

function combine(heads: readonly string[], tails: readonly string[]): string[] {
  const texts = heads.flatMap((head) => tails.map((tail) => head + tail));
  if (texts.length > MAX_SPELLINGS) throw new UncertainCommandError();
  return texts;
}

/**
 * What a substitution prints when its commands alone say so: the body of
 * `cat <<'EOF'`, and a number for `seq`. Undefined for any other.
 */
function printedText(commands: readonly ShellCommand[]): string | undefined {
  const [command, ...others] = commands;
  if (command === undefined || others.length > 0) return undefined;
  const [name, ...args] = command.words.map(textOf);
  const { heredocs, redirections } = command;
  if (redirections.length > 0) return undefined;
  if (name === "seq" && args.every((arg) => /^-?\d+$/.test(arg ?? ""))) {
    return "0";
  }
  const [heredoc, ...otherBodies] = heredocs;
  const printsBody = name === "cat" && args.length + otherBodies.length === 0;
  return printsBody && heredoc?.isLiteral === true ? heredoc.body : undefined;
}

/** The text of a word that holds no expansion. */
function textOf(word: ShellWord | undefined): string | undefined {
  if (word === undefined) return undefined;
  let text = "";
  for (const part of word) {
    if (part.kind !== "text") return undefined;
    text += part.text;
  }
  return text;
}

/** Every text `word` may stand for once its variables are replaced. */
function spellings(reading: Reading, word: ShellWord): string[] {
  let texts = [""];
  for (const part of word) {
    if (part.kind === "text") {
      texts = combine(texts, [part.text]);
      continue;
    }
    const printed =
      part.kind === "commands" ? printedText(part.commands) : undefined;
    const values =
      part.kind === "variable" ? reading.variables.get(part.name) : undefined;
    if (printed === undefined && values === undefined) {
      throw new UncertainCommandError();
    }
    texts = combine(texts, values ?? [printed ?? ""]);
  }
  return texts.flatMap(withoutBraces);
}

/** `text` once for each alternative its braces list. */
function withoutBraces(text: string): string[] {
  const single = text.replace(BRACE_NUMBERS, "0");
  if (BRACE_LETTERS.test(single)) throw new UncertainCommandError();
  const list = BRACE_LIST.exec(single);
  if (list === null) return [single];
  const head = single.slice(0, list.index);
  const tail = single.slice(list.index + list[0].length);
  const texts = (list[1] ?? "")
    .split(",")
    .flatMap((choice) => withoutBraces(head + choice + tail));
  if (texts.length > MAX_SPELLINGS) throw new UncertainCommandError();
  return texts;
}

function readLoop(reading: Reading, words: readonly ShellWord[]): void {
  const [keyword, variable, separator, ...values] = words;
  if (textOf(keyword) !== "for" || textOf(separator) !== "in") return;
  const name = textOf(variable) ?? "";
  if (!LOOP_VARIABLE.test(name) || Object.hasOwn(process.env, name)) return;
  const texts = values.flatMap((value) => spellings(reading, value));
  if (texts.some((text) => /\s/.test(text) || hasQuotedCharacter(text))) return;
  const known = reading.variables.get(name) ?? [""];
  reading.variables.set(name, [...known, ...texts]);
}

function enterFolder(reading: Reading, word: ShellWord | undefined): void {
  if (word === undefined) throw new UncertainCommandError();
  for (const text of spellings(reading, word)) {
    const folder = asTheCliReadsIt(unquotedText(text));
    if (folder === "" || folder.startsWith("-") || GLOB.test(text)) {
      throw new UncertainCommandError();
    }
    const entered = Array.from(reading.folders, (from) =>
      resolve(from, folder),
    );
    reading.folders = new Set([...reading.folders, ...entered]);
  }
  if (reading.folders.size > MAX_FOLDERS) throw new UncertainCommandError();
}

/** The options a shell is started with, and the word after them. */
function shellStart(args: readonly ShellWord[]) {
  const options: string[] = [];
  let at = 0;
  for (;;) {
    const option = textOf(args[at]) ?? "";
    if (!SHELL_OPTION.test(option)) break;
    at += SHELL_VALUE_FLAG.test(option) ? 2 : 1;
    if (option === OPTIONS_END) break;
    options.push(option);
  }
  return { options, operand: args[at] };
}

function readShellScript(reading: Reading, args: readonly ShellWord[]): void {
  const { options, operand } = shellStart(args);
  const isScriptGiven = options.some((option) => SCRIPT_FLAG.test(option));
  const readsInput =
    options.some((option) => INPUT_FLAG.test(option)) ||
    ["-", STANDARD_INPUT].includes(textOf(operand) ?? "");
  if (operand === undefined || (readsInput && !isScriptGiven)) {
    throw new UncertainCommandError();
  }
  if (!isScriptGiven) return;
  for (const script of spellings(reading, operand)) {
    readCommand(reading, unquotedText(script));
  }
}

/** Reads the commands a printed word substitutes; the text it prints names no file. */
function readPrinted(reading: Reading, word: ShellWord): void {
  for (const part of word) {
    if (part.kind === "commands") readCommands(reading, part.commands);
  }
}

function readWords(reading: Reading, words: readonly ShellWord[]): void {
  readLoop(reading, words);
  const command = words.findIndex((word) => !isLeadingKeyword(textOf(word)));
  const prints = PRINTING_COMMANDS.has(textOf(words[command]) ?? "");
  words.forEach((word, index) => {
    if (prints && textOf(word) === undefined) {
      readPrinted(reading, word);
      return;
    }
    const text = textOf(word) ?? "";
    const name = basename(text);
    if (UNREADABLE_COMMANDS.has(name) || OTHER_SHELLS.has(name)) {
      throw new UncertainCommandError();
    }
    if (POSIX_SHELLS.has(name))
      readShellScript(reading, words.slice(index + 1));
    if (
      SOURCING_COMMANDS.has(text) &&
      textOf(words[index + 1]) === STANDARD_INPUT
    ) {
      throw new UncertainCommandError();
    }
    if (name === "cd" || name === "chdir" || text === "-C") {
      enterFolder(reading, words[index + 1]);
    }
    reading.words.push(...spellings(reading, word));
  });
}

function readCommand(reading: Reading, script: string): void {
  const commands = readShellCommands(script);
  if (commands === undefined) throw new UncertainCommandError();
  readCommands(reading, commands);
}

function readCommands(
  reading: Reading,
  commands: readonly ShellCommand[],
): void {
  for (const { words, redirections } of commands) {
    readWords(reading, words);
    for (const word of redirections) {
      reading.words.push(...spellings(reading, word));
    }
  }
}

/** Whether a word gives a known variable another value, such as `read f` or `HOME=src`. */
function reassignsVariable({ variables, words }: Reading): boolean {
  return [...variables.keys()].some((name) => {
    const assigns = new RegExp(`^${name}(?:$|[+\\-]?=|\\[|\\+\\+|--)`);
    const loopHeads = name === HOME ? 0 : 1;
    return words.filter((word) => assigns.test(word)).length > loopHeads;
  });
}

function isLink(path: string): boolean {
  return lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink() === true;
}

/** The files `glob` names, a folder it reaches through a link included. */
function globFiles(
  glob: string,
  cwd: string,
  exclude: () => boolean,
): string[] {
  const segments = glob.split("/");
  const throughLinks = segments.slice(0, -1).flatMap((segment, index) => {
    if (!GLOB.test(segment)) return [];
    const folder = segments.slice(0, index + 1).join("/");
    const rest = segments.slice(index + 1).join("/");
    return globSync(folder, { cwd, exclude })
      .filter((found) => isLink(resolve(cwd, found)))
      .flatMap((link) => {
        if (GLOB.test(link)) throw new UncertainCommandError();
        return globFiles(`${link}/${rest}`, cwd, exclude);
      });
  });
  return [...globSync(glob, { cwd, exclude }), ...throughLinks];
}

/** The files the shell replaces the glob `pattern` with, taken from `cwd`. */
function expandedGlob(pattern: string, cwd: string): string[] {
  const rooted = pattern.startsWith(HOME_FOLDER)
    ? join(homedir(), pattern.slice(HOME_FOLDER.length))
    : pattern;
  let seen = 0;
  const countEntry = (): boolean => {
    seen += 1;
    if (seen > MAX_GLOB_ENTRIES) throw new UncertainCommandError();
    return false;
  };
  const globs = new Set([rooted, rooted.replace(RECURSIVE_GLOB, "*")]);
  return [...globs].flatMap((glob) => globFiles(glob, cwd, countEntry));
}

/** Each value the short options of `word` may hold: `.env` in `-T.env`. */
function optionValues(word: string): string[] {
  const letters = SHORT_OPTIONS.exec(word)?.[0].length ?? 0;
  if (letters > MAX_SPELLINGS) throw new UncertainCommandError();
  return Array.from({ length: Math.max(0, letters - 1) }, (_, index) =>
    word.slice(index + 2),
  );
}

/** The paths a program may read inside `word`, after an option, an `@` or a `:`. */
function attachedPaths(word: string): string[] {
  if (FILE_URL.test(word)) throw new UncertainCommandError();
  const values = optionValues(word);
  const marked = [...word.matchAll(PATH_MARKS)].map((mark) =>
    word.slice(mark.index + 1),
  );
  return [...values, ...marked].filter((path) => path !== "");
}

function pathsOf(text: string, cwd: string): CommandPath[] {
  const word = unquotedText(text);
  const tokens = [...new Set(namedPaths(word))];
  const named =
    tokens.length === 0
      ? []
      : [word, ...tokens, ...tokens.flatMap(attachedPaths)];
  const isGlob = GLOB.test(text);
  if (isGlob && hasQuotedCharacter(text)) throw new UncertainCommandError();
  const files = isGlob ? expandedGlob(text, cwd) : [];
  return [...named, ...files].map((path) => ({ path, cwd }));
}

/**
 * The words of `command` and the paths they name, as a shell reads them: quotes
 * and escapes joined, braces, globs and the variables of its `for` loops
 * replaced, the script of `sh -c` included. Each path is taken from every one
 * of `folders` and every folder the command enters. Undefined when a word
 * depends on what the command does not state, such as a variable or the output
 * of another command, or when a construct cannot be read. What a program works
 * out for itself, as `node -e` or `xargs` does, is not a word of the command.
 */
export function readCommandPaths(
  command: string,
  folders: readonly string[],
): CommandReading | undefined {
  const reading: Reading = {
    folders: new Set(folders),
    words: [],
    variables: new Map([[HOME, [homedir()]]]),
  };
  try {
    readCommand(reading, command);
    if (reassignsVariable(reading)) return undefined;
    const words = [...new Set(reading.words)].filter(
      (word) => !EXCLUSION_OPTION.test(word),
    );
    return {
      words: words.map(unquotedText),
      paths: [...reading.folders].flatMap((folder) =>
        words.flatMap((word) => pathsOf(word, folder)),
      ),
    };
  } catch {
    return undefined;
  }
}
