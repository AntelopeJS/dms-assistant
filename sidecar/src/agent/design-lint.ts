import { readFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import {
  DESIGN_LINT_ARGS,
  DESIGN_LINT_COMMAND,
  DESIGN_LINT_FINDING_REGEX,
  DESIGN_LINT_LOG_PREFIX,
  DESIGN_LINT_PACKAGE_FILENAME,
  DESIGN_LINT_SCRIPT,
} from "../constants/design-lint.js";
import {
  TYPECHECK_MAX_BUFFER_BYTES as DESIGN_LINT_MAX_BUFFER_BYTES,
  TYPECHECK_MAX_SUMMARY_LINES as DESIGN_LINT_MAX_FINDINGS,
  TYPECHECK_TIMEOUT_MS as DESIGN_LINT_TIMEOUT_MS,
} from "../constants/typecheck.js";
import {
  defaultExec,
  type ExecFn,
  readFailedCommand,
} from "./project-command.js";

export interface RunDesignLintOptions {
  targetRoot: string;
  exec?: ExecFn;
  logger?: Pick<Console, "warn">;
}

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
      file = path
        .relative(root, line.trim())
        .split(path.sep)
        .join(path.posix.sep);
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

/**
 * Runs the root's `lint:design` script within the typecheck's bounds. Returns
 * its findings, one per line, or null when the lint is clean, the root has no
 * such script, or the script failed without reporting a finding.
 */
export async function runDesignLint(
  opts: RunDesignLintOptions,
): Promise<string | null> {
  if (!(await hasDesignLintScript(opts.targetRoot))) return null;
  const exec = opts.exec ?? defaultExec;
  try {
    await exec(DESIGN_LINT_COMMAND, DESIGN_LINT_ARGS, {
      cwd: opts.targetRoot,
      timeout: DESIGN_LINT_TIMEOUT_MS,
      maxBuffer: DESIGN_LINT_MAX_BUFFER_BYTES,
    });
    return null;
  } catch (err) {
    const failure = readFailedCommand(err);
    const findings = parseFindings(failure.stdout, opts.targetRoot);
    if (findings.length === 0) {
      (opts.logger ?? console).warn(
        `${DESIGN_LINT_LOG_PREFIX} ${DESIGN_LINT_SCRIPT} did not report findings in ${opts.targetRoot}: ${failure.stderr || failure.stdout || failure.code}`,
      );
      return null;
    }
    return summarize(findings);
  }
}
