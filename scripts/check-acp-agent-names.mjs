import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const DEFAULT_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const TABLE_PATH = "sidecar/src/constants/acp-agents.ts";
const TABLE_NAMES = "ACP_AGENT_NAMES";

/**
 * The dashboard and the backend module read the ACP agents from the sidecar,
 * and the sidecar reads them from its table, so a fourth agent is one entry of
 * the table and no change anywhere else. Only the table and the tests name an
 * agent.
 */
const SCANNED_FOLDERS = [
  "frontend-vue/app",
  "frontend-vue/i18n",
  "src",
  "sidecar/src",
];
const TEXT_EXTENSIONS = [
  ".ts",
  ".vue",
  ".json",
  ".css",
  ".md",
  ".js",
  ".mjs",
  ".cjs",
];

/**
 * @param {string} path
 * @returns {string[]}
 */
function textFiles(path) {
  return readdirSync(path, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
    .filter((file) =>
      TEXT_EXTENSIONS.some((extension) => file.endsWith(extension)),
    );
}

/**
 * The names the table's `ACP_AGENT_NAMES` literal lists.
 * @param {string} tablePath
 * @returns {string[]}
 */
function agentNames(tablePath) {
  const text = readFileSync(tablePath, "utf8");
  const source = ts.createSourceFile(
    tablePath,
    text,
    ts.ScriptTarget.Latest,
    true,
  );
  /** @type {string[] | undefined} */
  let names;
  /** @param {ts.Node} node */
  const visit = (node) => {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.name.text === TABLE_NAMES &&
      node.initializer !== undefined
    ) {
      let value = node.initializer;
      while (
        ts.isAsExpression(value) ||
        ts.isSatisfiesExpression(value) ||
        ts.isParenthesizedExpression(value)
      ) {
        value = value.expression;
      }
      if (ts.isArrayLiteralExpression(value)) {
        names = value.elements
          .filter((element) => ts.isStringLiteralLike(element))
          .map((element) => element.text);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  if (names === undefined || names.length === 0) {
    throw new Error(
      `${TABLE_PATH} has no ${TABLE_NAMES} array literal of strings to read the agents' names from.`,
    );
  }
  return names;
}

/**
 * Any case, anywhere in a line, up to the end of a word: an identifier such as `geminiCli` names an agent as much as
 * a word does, while `openCodex` names Codex.
 * @param {string} name
 * @returns {RegExp}
 */
function patternOf(name) {
  const anyCase = name
    .split("")
    .map((char) =>
      /[a-z]/i.test(char)
        ? `[${char.toLowerCase()}${char.toUpperCase()}]`
        : char.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
    )
    .join("");
  return new RegExp(`${anyCase}(?![a-z])`);
}

/**
 * Every place under the scanned folders that names an agent of the table.
 * @param {string} root
 * @returns {string[]}
 */
export function findings(root) {
  const tablePath = join(root, TABLE_PATH);
  if (!existsSync(tablePath)) {
    throw new Error(
      `${TABLE_PATH} does not exist: the sidecar's table of ACP agents is where the names this rule keeps out of the dashboard and the module are read from.`,
    );
  }
  const patterns = agentNames(tablePath).map((name) => ({
    name,
    pattern: patternOf(name),
  }));
  return SCANNED_FOLDERS.filter((folder) => existsSync(join(root, folder)))
    .flatMap((folder) => textFiles(join(root, folder)))
    .filter((file) => file !== tablePath)
    .flatMap((file) =>
      readFileSync(file, "utf8")
        .split("\n")
        .flatMap((line, index) =>
          patterns
            .filter(({ pattern }) => pattern.test(line))
            .map(
              ({ name }) =>
                `${relative(root, file).split(sep).join("/")}:${index + 1}: "${name}" is an ACP agent of the sidecar's table`,
            ),
        ),
    );
}

const [, entry, rootArgument] = process.argv;
if (entry !== undefined && resolve(entry) === fileURLToPath(import.meta.url)) {
  try {
    const found = findings(resolve(rootArgument ?? DEFAULT_ROOT));
    if (found.length > 0) {
      console.error(found.join("\n"));
      console.error(
        `Read the ACP agents from the sidecar's statuses: only ${TABLE_PATH} and its tests name one.`,
      );
      process.exit(1);
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}
