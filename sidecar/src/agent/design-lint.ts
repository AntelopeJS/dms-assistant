import { readFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import {
  DESIGN_LINT_ARGS,
  DESIGN_LINT_COMMAND,
  DESIGN_LINT_FINDING_REGEX,
  DESIGN_LINT_LOG_PREFIX,
  DESIGN_LINT_MAX_BUFFER_BYTES,
  DESIGN_LINT_MAX_FINDINGS,
  DESIGN_LINT_PACKAGE_FILENAME,
  DESIGN_LINT_SCRIPT,
  DESIGN_LINT_TIMEOUT_MS,
} from "../constants/design-lint.js";
import {
  defaultExec,
  type ExecFn,
  readFailedCommand,
} from "./project-command.js";

/**
 * A root's design-system lint. `ran` is false when the root has no
 * `lint:design` script or the script could not report findings; `summary`
 * then is empty, and otherwise lists one finding per line.
 */
export interface DesignLintResult {
  ran: boolean;
  ok: boolean;
  summary: string;
}

export interface RunDesignLintOptions {
  targetRoot: string;
  exec?: ExecFn;
  logger?: Pick<Console, "warn">;
}

const NOT_RUN: DesignLintResult = { ran: false, ok: true, summary: "" };

const DesignLintPackageSchema = z.object({
  scripts: z.object({ [DESIGN_LINT_SCRIPT]: z.string() }),
});

async function hasDesignLintScript(root: string): Promise<boolean> {
  try {
    const file = path.join(root, DESIGN_LINT_PACKAGE_FILENAME);
    return DesignLintPackageSchema.safeParse(
      JSON.parse(await readFile(file, "utf8")),
    ).success;
  } catch {
    return false;
  }
}

/**
 * Reads ESLint's stylish report into `file:line:col severity message rule`
 * lines, with each file relative to the root.
 */
function parseFindings(output: string, root: string): string[] {
  const findings: string[] = [];
  let file = "";
  for (const line of output.split(/\r?\n/)) {
    const finding = DESIGN_LINT_FINDING_REGEX.exec(line);
    if (finding !== null) {
      const [, position, severity, rest] = finding;
      const message = (rest ?? "").trim().replace(/\s{2,}/g, " ");
      findings.push(`${file}:${position} ${severity} ${message}`);
    } else if (line.length > 0 && !/^\s/.test(line)) {
      file = path.relative(root, line.trim());
    }
  }
  return findings;
}

function summarize(findings: string[]): string {
  const shown = findings.slice(0, DESIGN_LINT_MAX_FINDINGS);
  const omitted = findings.length - shown.length;
  if (omitted > 0) {
    shown.push(`…and ${omitted} more finding${omitted === 1 ? "" : "s"}.`);
  }
  return shown.join("\n");
}

/** Runs the root's `lint:design` script, within the typecheck's bounds. */
export async function runDesignLint(
  opts: RunDesignLintOptions,
): Promise<DesignLintResult> {
  if (!(await hasDesignLintScript(opts.targetRoot))) return NOT_RUN;
  const exec = opts.exec ?? defaultExec;
  try {
    await exec(DESIGN_LINT_COMMAND, DESIGN_LINT_ARGS, {
      cwd: opts.targetRoot,
      timeout: DESIGN_LINT_TIMEOUT_MS,
      maxBuffer: DESIGN_LINT_MAX_BUFFER_BYTES,
    });
    return { ran: true, ok: true, summary: "" };
  } catch (err) {
    const failure = readFailedCommand(err);
    const findings = parseFindings(failure.stdout, opts.targetRoot);
    if (findings.length === 0) {
      (opts.logger ?? console).warn(
        `${DESIGN_LINT_LOG_PREFIX} ${DESIGN_LINT_SCRIPT} did not report findings in ${opts.targetRoot}: ${failure.stderr || failure.stdout || failure.code}`,
      );
      return NOT_RUN;
    }
    return { ran: true, ok: false, summary: summarize(findings) };
  }
}
