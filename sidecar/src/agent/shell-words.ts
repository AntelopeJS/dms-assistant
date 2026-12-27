/**
 * One piece of a shell word: text, a variable, the commands of a substitution,
 * or an expansion whose value this module does not work out.
 */
type WordPart =
  | { kind: "text"; text: string }
  | { kind: "variable"; name: string }
  | { kind: "commands"; commands: ShellCommand[] }
  | { kind: "opaque" };

export type ShellWord = readonly WordPart[];

interface Heredoc {
  body: string;
  /** Whether the shell expands nothing in the body: its delimiter is quoted. */
  isLiteral: boolean;
}

/** One simple command: its words, the files it redirects to or from, and its here-documents. */
export interface ShellCommand {
  words: ShellWord[];
  redirections: ShellWord[];
  heredocs: Heredoc[];
}

interface PendingHeredoc {
  delimiter: string;
  isLiteral: boolean;
  isIndented: boolean;
  command: ShellCommand;
}

interface Reader {
  text: string;
  at: number;
}

const emptyCommand = (): ShellCommand => ({
  words: [],
  redirections: [],
  heredocs: [],
});

class UnreadableShellError extends Error {}

const QUOTED_OFFSET = 0xe000;
const ACTIVE_CHARACTERS = /[*?[\]{},]/g;
const QUOTED_CHARACTERS = /[\uE000-\uE07F]/g;

const BLANK = /(?:[ \t]|\\\n)+/y;
const COMMENT = /#[^\n]*/y;
const HEREDOC_START = /<<(-?)(?!<)[ \t]*/y;
const OPERATOR = /&&|\|\||;;|<<<|&>>?|[<>]&|>>|>\||<>|[;&|\n<>]/y;
const REDIRECTION = /[<>]/;
const PLAIN_TEXT = /[^\s\\'"`$;&|()<>]+/y;
const SINGLE_QUOTED = /'([^']*)'/y;
const DOUBLE_QUOTED_TEXT = /[^"\\$`]+/y;
const DOUBLE_QUOTED_ESCAPE = /\\([$`"\\\n])/y;
const BACKTICK_SCRIPT = /`((?:\\[^]|[^`\\])*)`/y;
const BACKTICK_ESCAPE = /\\([$`\\"])/g;
const VARIABLE = /\$(?:\{([A-Za-z_]\w*)\}|([A-Za-z_]\w*))/y;
/** Expansions that are always a number: `$?`, `$$`, `$#`. */
const NUMBER_VARIABLE = /\$[?$#]/y;
const SUBSTITUTION_START = /\$\((?!\()/y;
const OPAQUE_EXPANSION = /\$(?:\{[^{}$'"`\\]*\}|[\d@*_!-])/y;
/** `$'…'`, whose escapes spell any character, and the `$` of `$"…"`. */
const OPAQUE_QUOTING = /\$(?:'(?:\\[^]|[^'\\])*'|(?="))/y;
const UNSUPPORTED_EXPANSION = /\$[({]/y;
const EXPANDED_COMMAND = /(?<!\\)(?:`|\$\()/;

/** `text` with the characters a shell gives a meaning to marked as quoted. */
function quoted(text: string): string {
  return text.replace(ACTIVE_CHARACTERS, (character) =>
    String.fromCharCode(QUOTED_OFFSET + character.charCodeAt(0)),
  );
}

/** The text of a word as the command gets it, its quoted characters unmarked. */
export function unquotedText(text: string): string {
  return text.replace(QUOTED_CHARACTERS, (character) =>
    String.fromCharCode(character.charCodeAt(0) - QUOTED_OFFSET),
  );
}

export function hasQuotedCharacter(text: string): boolean {
  return text.search(QUOTED_CHARACTERS) >= 0;
}

function take(reader: Reader, pattern: RegExp): RegExpExecArray | undefined {
  pattern.lastIndex = reader.at;
  const match = pattern.exec(reader.text);
  if (match === null) return undefined;
  reader.at = pattern.lastIndex;
  return match;
}

function peek(reader: Reader): string {
  return reader.text.charAt(reader.at);
}

function textPart(text: string): WordPart {
  return { kind: "text", text };
}

function readSubstitution(reader: Reader): WordPart | undefined {
  const backtick = take(reader, BACKTICK_SCRIPT)?.[1];
  if (backtick !== undefined) {
    const script = backtick.replace(BACKTICK_ESCAPE, "$1");
    return { kind: "commands", commands: readScript(script) };
  }
  if (take(reader, SUBSTITUTION_START) === undefined) return undefined;
  const commands = readCommands(reader);
  if (peek(reader) !== ")") throw new UnreadableShellError();
  reader.at += 1;
  return { kind: "commands", commands };
}

function readExpansion(reader: Reader): WordPart | undefined {
  const variable = take(reader, VARIABLE);
  if (variable !== undefined) {
    return { kind: "variable", name: variable[1] ?? variable[2] ?? "" };
  }
  if (take(reader, NUMBER_VARIABLE) !== undefined) return textPart("0");
  if (take(reader, OPAQUE_EXPANSION) !== undefined) return { kind: "opaque" };
  const substitution = readSubstitution(reader);
  if (substitution !== undefined) return substitution;
  if (take(reader, UNSUPPORTED_EXPANSION) !== undefined) {
    throw new UnreadableShellError();
  }
  return undefined;
}

function readDoubleQuoted(reader: Reader): WordPart[] {
  const parts: WordPart[] = [textPart("")];
  reader.at += 1;
  while (peek(reader) !== '"') {
    if (reader.at >= reader.text.length) throw new UnreadableShellError();
    const plain = take(reader, DOUBLE_QUOTED_TEXT)?.[0];
    const escaped = take(reader, DOUBLE_QUOTED_ESCAPE)?.[1];
    if (plain !== undefined || escaped !== undefined) {
      const text = `${plain ?? ""}${escaped === "\n" ? "" : (escaped ?? "")}`;
      parts.push(textPart(quoted(text)));
      continue;
    }
    const expansion = readExpansion(reader);
    if (expansion !== undefined) {
      parts.push(expansion);
    } else if (peek(reader) !== '"') {
      parts.push(textPart(readCharacter(reader)));
    }
  }
  reader.at += 1;
  return parts;
}

function readCharacter(reader: Reader): string {
  const character = peek(reader);
  reader.at += 1;
  return character;
}

function readPiece(reader: Reader): WordPart[] | undefined {
  const plain = take(reader, PLAIN_TEXT)?.[0];
  if (plain !== undefined) return [textPart(plain)];
  const single = take(reader, SINGLE_QUOTED)?.[1];
  if (single !== undefined) return [textPart(quoted(single))];
  const next = peek(reader);
  if (next === '"') return readDoubleQuoted(reader);
  if (next === "\\") {
    reader.at += 1;
    const escaped = readCharacter(reader);
    return [textPart(escaped === "\n" ? "" : quoted(escaped))];
  }
  if (take(reader, OPAQUE_QUOTING) !== undefined) return [{ kind: "opaque" }];
  if (next === "$" || next === "`") {
    const expansion = readExpansion(reader);
    if (expansion !== undefined) return [expansion];
    return next === "$" ? [textPart(readCharacter(reader))] : undefined;
  }
  return undefined;
}

function readWord(reader: Reader): ShellWord | undefined {
  const parts: WordPart[] = [];
  for (;;) {
    const piece = readPiece(reader);
    if (piece === undefined) break;
    parts.push(...piece);
  }
  if (parts.length === 0) return undefined;
  if (peek(reader) === "(") throw new UnreadableShellError();
  return parts;
}

function readDelimiter(
  reader: Reader,
  isIndented: boolean,
  command: ShellCommand,
): PendingHeredoc {
  const start = reader.at;
  const word = readWord(reader);
  if (word === undefined) throw new UnreadableShellError();
  const delimiter = word.map((part) => {
    if (part.kind !== "text") throw new UnreadableShellError();
    return unquotedText(part.text);
  });
  const isLiteral = /['"\\]/.test(reader.text.slice(start, reader.at));
  return { delimiter: delimiter.join(""), isLiteral, isIndented, command };
}

/** Reads the body of each here-document announced on the line that just ended. */
function readBodies(reader: Reader, pending: PendingHeredoc[]): void {
  for (const { delimiter, isLiteral, isIndented, command } of pending) {
    const lines: string[] = [];
    for (;;) {
      if (reader.at >= reader.text.length) throw new UnreadableShellError();
      const end = reader.text.indexOf("\n", reader.at);
      const stop = end < 0 ? reader.text.length : end;
      const line = reader.text.slice(reader.at, stop);
      reader.at = Math.min(stop + 1, reader.text.length);
      if ((isIndented ? line.replace(/^\t+/, "") : line) === delimiter) break;
      lines.push(line);
    }
    const body = lines.join("\n");
    if (!isLiteral && EXPANDED_COMMAND.test(body)) {
      throw new UnreadableShellError();
    }
    command.heredocs.push({ body, isLiteral });
  }
  pending.length = 0;
}

/** Reads commands up to the end of the text, or up to a `)` nothing opened. */
function readCommands(reader: Reader): ShellCommand[] {
  const commands: ShellCommand[] = [];
  const pending: PendingHeredoc[] = [];
  let command = emptyCommand();
  let depth = 0;
  let isRedirected = false;
  const endCommand = (): void => {
    commands.push(command);
    command = emptyCommand();
    isRedirected = false;
  };
  while (reader.at < reader.text.length) {
    if (take(reader, BLANK) ?? take(reader, COMMENT)) continue;
    const heredoc = take(reader, HEREDOC_START);
    if (heredoc !== undefined) {
      pending.push(readDelimiter(reader, heredoc[1] === "-", command));
      continue;
    }
    const operator = take(reader, OPERATOR)?.[0];
    if (operator !== undefined) {
      if (REDIRECTION.test(operator)) isRedirected = true;
      else endCommand();
      if (operator === "\n") readBodies(reader, pending);
      continue;
    }
    if (peek(reader) === "(" || peek(reader) === ")") {
      if (peek(reader) === ")" && depth === 0) break;
      depth += readCharacter(reader) === "(" ? 1 : -1;
      endCommand();
      continue;
    }
    const word = readWord(reader);
    if (word === undefined) throw new UnreadableShellError();
    (isRedirected ? command.redirections : command.words).push(word);
    isRedirected = false;
  }
  if (pending.length > 0) throw new UnreadableShellError();
  endCommand();
  return commands.filter(
    ({ words, redirections, heredocs }) =>
      words.length + redirections.length + heredocs.length > 0,
  );
}

function readScript(script: string): ShellCommand[] {
  const reader: Reader = { text: script, at: 0 };
  const commands = readCommands(reader);
  if (reader.at < script.length) throw new UnreadableShellError();
  return commands;
}

/**
 * The simple commands of `script` as a POSIX shell reads them, those of groups
 * and subshells included, or undefined when it holds a construct this module
 * does not read, an unclosed quote included. In the text of a word, the glob
 * and brace characters the shell takes literally are marked: see
 * {@link unquotedText}.
 */
export function readShellCommands(script: string): ShellCommand[] | undefined {
  try {
    return readScript(script);
  } catch (error) {
    if (error instanceof UnreadableShellError) return undefined;
    throw error;
  }
}
