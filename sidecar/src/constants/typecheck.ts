export const TYPECHECK_COMMAND = "pnpm";
/**
 * The first check of a root reads every file. It leaves a build info file, so
 * the next ones check again only what changed and what depends on it.
 */
export const TYPECHECK_ARGS: readonly string[] = [
  "exec",
  "tsc",
  "--noEmit",
  "-p",
  "tsconfig.json",
  "--incremental",
  "--tsBuildInfoFile",
  "node_modules/.cache/dms-assistant/typecheck.tsbuildinfo",
];
export const TYPECHECK_TSCONFIG_FILENAME = "tsconfig.json";
export const TYPECHECK_TIMEOUT_MS = 60_000;
export const TYPECHECK_MAX_BUFFER_BYTES = 8 * 1024 * 1024;
export const TYPECHECK_MAX_SUMMARY_LINES = 30;

/**
 * tsc could not write its build info, the one file `--noEmit` leaves it to
 * write, as in a read-only `node_modules`. The check itself is complete.
 */
export const TYPECHECK_BUILD_INFO_ERROR = "error TS5033:";
export const TYPECHECK_ERROR_LINE_REGEX = /error TS(?!5033:)\d+/;

export const TYPECHECK_LOG_PREFIX = "[typecheck]";
export const TYPECHECK_CLEAN_MESSAGE = "No type errors.";
export const TYPECHECK_NO_TSCONFIG_MESSAGE =
  "No tsconfig.json in the target module — skipped type check.";
export const TYPECHECK_UNAVAILABLE_MESSAGE =
  "Could not run tsc (compiler unavailable or misconfigured) — skipped type check.";
export const TYPECHECK_ERRORS_PREFIX = "Type errors found:";

export const TYPECHECK_TOOL_NAME = "typecheck";
