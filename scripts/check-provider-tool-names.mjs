import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative, sep } from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";
import { z } from "zod";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SCANNED_FOLDERS = ["sidecar/src", "frontend-vue/app"];

/**
 * Only a provider adapter knows the names its provider gives its tools. Every
 * other part of the sidecar and the chat reads the provider-neutral tool item
 * the adapters map each call to, so a third provider plugs in without them.
 */
const ADAPTER_PATHS = [
  "sidecar/src/providers/",
  "sidecar/src/constants/claude.ts",
];
const SOURCE_EXTENSIONS = [".ts", ".vue"];
const VUE_SCRIPT = /<script\b[^>]*>([\s\S]*?)<\/script>/g;

/** Names Claude Code no longer ships, still found in old transcripts. */
const RETIRED_TOOL_NAMES = [
  "Task",
  "MultiEdit",
  "LS",
  "NotebookRead",
  "BashOutput",
  "KillShell",
  "KillBash",
  "SlashCommand",
];

const SdkSchema = z.object({ BUILTIN_TOOL_NAMES: z.array(z.string()) });

/**
 * @typedef {{ text: string, line: number }} Literal
 */

/** @returns {Promise<Set<string>>} */
async function claudeToolNames() {
  const require = createRequire(join(ROOT, "sidecar/package.json"));
  const sdkPath = require.resolve("@anthropic-ai/claude-agent-sdk");
  const sdk = SdkSchema.parse(await import(pathToFileURL(sdkPath).href));
  return new Set([...sdk.BUILTIN_TOOL_NAMES, ...RETIRED_TOOL_NAMES]);
}

/**
 * @param {string} folder
 * @returns {string[]}
 */
function sourceFiles(folder) {
  return readdirSync(join(ROOT, folder), {
    recursive: true,
    withFileTypes: true,
  })
    .filter((entry) => entry.isFile())
    .map((entry) =>
      relative(ROOT, join(entry.parentPath, entry.name)).split(sep).join("/"),
    )
    .filter((path) =>
      SOURCE_EXTENSIONS.some((extension) => path.endsWith(extension)),
    )
    .filter(
      (path) => !ADAPTER_PATHS.some((adapter) => path.startsWith(adapter)),
    );
}

/**
 * @param {string} path
 * @returns {string[]}
 */
function scriptsOf(path) {
  const text = readFileSync(join(ROOT, path), "utf8");
  if (!path.endsWith(".vue")) return [text];
  return [...text.matchAll(VUE_SCRIPT)].map((match) => match[1] ?? "");
}

/**
 * @param {string} path
 * @param {string} script
 * @returns {Literal[]}
 */
function stringLiterals(path, script) {
  const source = ts.createSourceFile(
    path,
    script,
    ts.ScriptTarget.Latest,
    true,
  );
  /** @type {Literal[]} */
  const found = [];
  /** @param {ts.Node & { text: string }} named */
  const record = (named) => {
    const start = source.getLineAndCharacterOfPosition(named.getStart(source));
    found.push({ text: named.text, line: start.line + 1 });
  };
  /** @param {ts.Node} node */
  const visit = (node) => {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      record(node);
    } else if (ts.isPropertyAssignment(node) && ts.isIdentifier(node.name)) {
      record(node.name);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

const names = await claudeToolNames();
const findings = SCANNED_FOLDERS.flatMap(sourceFiles).flatMap((path) =>
  scriptsOf(path).flatMap((script) =>
    stringLiterals(path, script)
      .filter((literal) => names.has(literal.text))
      .map(
        (literal) =>
          `${path}:${literal.line}: "${literal.text}" is a Claude Code tool name`,
      ),
  ),
);

if (findings.length > 0) {
  console.error(findings.join("\n"));
  console.error(
    "Only the provider adapters under sidecar/src/providers/ name a provider's tools: read the call's tool item instead.",
  );
  process.exit(1);
}
