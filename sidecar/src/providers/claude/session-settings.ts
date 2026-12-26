import type { Options } from "@anthropic-ai/claude-agent-sdk";
import { SECRET_FILE_GLOBS } from "../../agent/secret-file-globs.js";

const FIRST_CHARACTER = 0x0001;
const LAST_CHARACTER = 0xffff;
const NEGATED_CLASS = /\[!([^\]]*)\]/g;

function characterRange(first: number, last: number): string {
  return first > last
    ? ""
    : `${String.fromCharCode(first)}-${String.fromCharCode(last)}`;
}

/**
 * `glob` with each `[!...]` class, which Claude Code's permission rules read as
 * a plain class, spelled out as the ranges of every other character.
 */
function withoutNegatedClasses(glob: string): string {
  return glob.replace(NEGATED_CLASS, (_, excluded: string) => {
    const codes = excluded
      .split("")
      .map((character) => character.charCodeAt(0))
      .sort((a, b) => a - b);
    const ranges = [...codes, LAST_CHARACTER + 1].map((code, index) =>
      characterRange((codes[index - 1] ?? FIRST_CHARACTER - 1) + 1, code - 1),
    );
    return `[${ranges.join("")}]`;
  });
}

/**
 * `Read` rules that deny every secret file anywhere on the machine (`//` is
 * the filesystem root, not the session's working directory), the templates
 * left readable. The CLI applies them to a file a skill pulls in with an `@`
 * reference, which no hook sees, and through a link to such a file.
 */
export const SECRET_FILE_READ_DENY_RULES: readonly string[] =
  SECRET_FILE_GLOBS.map((glob) => `Read(//**/${withoutNegatedClasses(glob)})`);

/**
 * The flag settings every session starts with, so that nothing a skill
 * carries can hand the agent a `.env` value unasked, in any mode:
 * - its inline shell lines (`!` and a command in backticks) get a placeholder
 *   instead of running as the skill loads;
 * - its `hooks` frontmatter, and any settings or plugin hook, does not run;
 *   the sidecar's own hooks are SDK callbacks, which this does not reach;
 * - an `@` reference to a secret file is refused.
 *
 * Every request also leaves out what the chat does not use: the auto memory,
 * whose directory lies outside the project and which MCP mode cannot write,
 * and the git commit and pull request instructions with their status
 * snapshot, since the chat keeps its own change sets.
 */
export const SDK_SESSION_SETTINGS = {
  disableSkillShellExecution: true,
  disableAllHooks: true,
  permissions: { deny: [...SECRET_FILE_READ_DENY_RULES] },
  autoMemoryEnabled: false,
  includeGitInstructions: false,
} satisfies Exclude<Options["settings"], string | undefined>;

/**
 * The `allowedTools` every session starts with. The native CLI gives a
 * session the Glob and Grep tools only when its `--tools` or `--allowedTools`
 * names one of them; otherwise it leaves them out for the `find` and `grep`
 * it embeds in Bash. Each rule carries a path, so it is not a bare allow of
 * the whole tool: the CLI matches a search's path against `Read` rules only,
 * and a search outside the project still reaches `canUseTool`.
 */
export const SDK_SEARCH_TOOL_RULES: readonly string[] = [
  "Glob(./**)",
  "Grep(./**)",
];
