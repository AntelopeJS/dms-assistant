import { globSync } from "node:fs";
import { homedir } from "node:os";
import { basename, resolve } from "node:path";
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
const SCRIPT_FLAG = /^-\w*c\w*$/;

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

function readShellScript(reading: Reading, args: readonly ShellWord[]): void {
  const flag = args.findIndex((word) => SCRIPT_FLAG.test(textOf(word) ?? ""));
  const operand = args
    .slice(flag + 1)
    .find((word) => !/^[-+]/.test(textOf(word) ?? ""));
  if (operand === undefined) throw new UncertainCommandError();
  if (flag < 0) return;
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

/** The files the shell replaces the glob `pattern` with, taken from `cwd`. */
function expandedGlob(pattern: string, cwd: string): string[] {
  let seen = 0;
  const countEntry = (): boolean => {
    seen += 1;
    if (seen > MAX_GLOB_ENTRIES) throw new UncertainCommandError();
    return false;
  };
  const globs = new Set([pattern, pattern.replace(RECURSIVE_GLOB, "*")]);
  return [...globs].flatMap((glob) =>
    globSync(glob, { cwd, exclude: countEntry }),
  );
}

function pathsOf(text: string, cwd: string): CommandPath[] {
  const word = unquotedText(text);
  const tokens = [...new Set(namedPaths(word))];
  const named = tokens.length === 0 ? [] : [word, ...tokens];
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
