import { existsSync } from "node:fs";
import path from "node:path";
import {
  TYPECHECK_ARGS,
  TYPECHECK_BUILD_INFO_ERROR,
  TYPECHECK_CLEAN_MESSAGE,
  TYPECHECK_COMMAND,
  TYPECHECK_ERROR_LINE_REGEX,
  TYPECHECK_ERRORS_PREFIX,
  TYPECHECK_LOG_PREFIX,
  TYPECHECK_MAX_BUFFER_BYTES,
  TYPECHECK_MAX_SUMMARY_LINES,
  TYPECHECK_NO_TSCONFIG_MESSAGE,
  TYPECHECK_TIMEOUT_MS,
  TYPECHECK_TSCONFIG_FILENAME,
  TYPECHECK_UNAVAILABLE_MESSAGE,
} from "../constants/typecheck.js";
import {
  defaultExec,
  type ExecFn,
  readFailedCommand,
} from "./project-command.js";

export interface TypecheckResult {
  ran: boolean;
  ok: boolean;
  errorCount: number;
  summary: string;
}

export interface RunTypecheckOptions {
  targetRoot: string;
  timeoutMs?: number;
  exec?: ExecFn;
  logger?: Pick<Console, "warn">;
}

export function parseTscOutput(
  output: string,
): Pick<TypecheckResult, "errorCount" | "summary"> {
  const lines = output
    .split(/\r?\n/)
    .filter((line) => TYPECHECK_ERROR_LINE_REGEX.test(line))
    .map((line) => line.trim());
  if (lines.length === 0) return { errorCount: 0, summary: "" };
  const shown = lines.slice(0, TYPECHECK_MAX_SUMMARY_LINES);
  const omitted = lines.length - shown.length;
  const tail =
    omitted > 0
      ? `\n…and ${omitted} more error${omitted === 1 ? "" : "s"}.`
      : "";
  return {
    errorCount: lines.length,
    summary: `${TYPECHECK_ERRORS_PREFIX}\n${shown.join("\n")}${tail}`,
  };
}

function skipped(summary: string): TypecheckResult {
  return { ran: false, ok: true, errorCount: 0, summary };
}

function clean(): TypecheckResult {
  return {
    ran: true,
    ok: true,
    errorCount: 0,
    summary: TYPECHECK_CLEAN_MESSAGE,
  };
}

export async function runTypecheck(
  opts: RunTypecheckOptions,
): Promise<TypecheckResult> {
  const logger = opts.logger ?? console;
  const tsconfig = path.join(opts.targetRoot, TYPECHECK_TSCONFIG_FILENAME);
  if (!existsSync(tsconfig)) {
    logger.warn(
      `${TYPECHECK_LOG_PREFIX} no ${TYPECHECK_TSCONFIG_FILENAME} in ${opts.targetRoot}; skipping`,
    );
    return skipped(TYPECHECK_NO_TSCONFIG_MESSAGE);
  }
  const exec = opts.exec ?? defaultExec;
  try {
    await exec(TYPECHECK_COMMAND, TYPECHECK_ARGS, {
      cwd: opts.targetRoot,
      timeout: opts.timeoutMs ?? TYPECHECK_TIMEOUT_MS,
      maxBuffer: TYPECHECK_MAX_BUFFER_BYTES,
    });
    return clean();
  } catch (err) {
    const failure = readFailedCommand(err);
    const output = `${failure.stdout}\n${failure.stderr}`;
    const { errorCount, summary } = parseTscOutput(output);
    if (errorCount === 0) {
      if (output.includes(TYPECHECK_BUILD_INFO_ERROR)) return clean();
      logger.warn(
        `${TYPECHECK_LOG_PREFIX} tsc did not run cleanly in ${opts.targetRoot}: ${failure.stderr || failure.code}`,
      );
      return skipped(TYPECHECK_UNAVAILABLE_MESSAGE);
    }
    return { ran: true, ok: false, errorCount, summary };
  }
}

function normalize(root: string): string {
  return path.resolve(root);
}

function isWithin(root: string, target: string): boolean {
  return target === root || target.startsWith(`${root}${path.sep}`);
}

export function resolveModuleRootForFile(
  filePath: string,
  knownRoots: readonly string[],
): string | null {
  const abs = path.resolve(filePath);
  let best: string | null = null;
  for (const root of knownRoots) {
    const r = normalize(root);
    if (!isWithin(r, abs)) continue;
    if (best === null || r.length > best.length) best = r;
  }
  return best;
}
